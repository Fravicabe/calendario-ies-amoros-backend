import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { isAcademicYear } from '../../lib/validators.js';

/** Préstamo hasta final de curso o donación definitiva (spec 002). */
export const LEGACY_KINDS = ['loan', 'gift'] as const;
export const LEGACY_CONDITIONS = ['new', 'good', 'used', 'worn'] as const;
export const LEGACY_STATUSES = [
  'proposed',
  'available',
  'lent',
  'given',
  'rejected',
  'retired',
  'withdrawn',
] as const;
export const LEGACY_ACTIONS = [
  'proposed',
  'registered',
  'edited',
  'approved',
  'rejected',
  'withdrawn',
  'lent',
  'given',
  'returned',
  'retired',
] as const;

export type LegacyKind = (typeof LEGACY_KINDS)[number];
export type LegacyCondition = (typeof LEGACY_CONDITIONS)[number];
export type LegacyStatus = (typeof LEGACY_STATUSES)[number];
export type LegacyAction = (typeof LEGACY_ACTIONS)[number];

export const MAX_PHOTOS = 3;

const historySchema = new Schema(
  {
    at: { type: Date, required: true },
    by: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: { type: String, enum: LEGACY_ACTIONS, required: true },
    note: { type: String, trim: true, maxlength: 300 },
  },
  { _id: false },
);

/**
 * Un objeto de Legado. La asignatura se guarda por nombre (y una clave normalizada) porque
 * cada curso académico tiene sus propios registros de asignaturas: así un libro donado en
 * 2025-2026 se ofrece en 2026-2027 a los cursos que tengan una asignatura con ese nombre.
 */
const itemSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 100 },
    // Texto plano: el frontend lo muestra escapado, nunca como HTML.
    description: { type: String, trim: true, maxlength: 1000, default: '' },
    kind: { type: String, enum: LEGACY_KINDS, required: true },
    condition: { type: String, enum: LEGACY_CONDITIONS, required: true },
    subjectName: { type: String, required: true, trim: true, maxlength: 100 },
    subjectKey: { type: String, required: true },
    // Sin donante si quien gestiona lo registra sin saber de quién es (o lo da el centro).
    donorId: { type: Schema.Types.ObjectId, ref: 'User' },
    // Promoción donante, lo único que ve el alumnado de quién lo donó (RF-L02). Sin donante
    // no hay promoción y el objeto no cuenta para el ranking.
    promotion: {
      type: new Schema(
        {
          courseName: { type: String, required: true, maxlength: 60 },
          academicYear: {
            type: String,
            required: true,
            validate: { validator: isAcademicYear, message: 'Curso académico no válido' },
          },
        },
        { _id: false },
      ),
    },
    status: { type: String, enum: LEGACY_STATUSES, required: true, default: 'proposed' },
    location: { type: String, trim: true, maxlength: 100 },
    estimatedValueCents: { type: Number, min: 0, max: 100_000_00 },
    photoIds: {
      type: [{ type: Schema.Types.ObjectId, ref: 'LegacyPhoto' }],
      default: [],
      validate: {
        validator: (ids: unknown[]) => ids.length <= MAX_PHOTOS,
        message: 'Demasiadas fotos',
      },
    },
    noPeopleDeclared: { type: Boolean, required: true },
    history: { type: [historySchema], default: [] },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

itemSchema.index({ status: 1, subjectKey: 1 });
itemSchema.index({ donorId: 1, status: 1 });

export type LegacyItemFields = InferSchemaType<typeof itemSchema>;
export type LegacyItemDoc = LegacyItemFields & { _id: Types.ObjectId };
export const LegacyItem = model('LegacyItem', itemSchema);

/** Fotos sin metadatos. El binario no se lee salvo para servir la imagen. */
const photoSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'LegacyItem', required: true },
    mime: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp'], required: true },
    data: { type: Buffer, required: true, select: false },
    size: { type: Number, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

photoSchema.index({ itemId: 1 });

export const LegacyPhoto = model('LegacyPhoto', photoSchema);

export const REQUEST_STATUSES = ['pending', 'fulfilled', 'cancelled', 'closed'] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/**
 * Petición de un objeto (L3). `closed`: el objeto dejó de estar disponible (se donó a otra
 * persona o se retiró) antes de que le tocara.
 */
const requestSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'LegacyItem', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    reason: { type: String, required: true, trim: true, minlength: 1, maxlength: 300 },
    status: { type: String, enum: REQUEST_STATUSES, required: true, default: 'pending' },
    resolvedAt: { type: Date },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

// Una sola petición pendiente por alumno y objeto.
requestSchema.index(
  { itemId: 1, studentId: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
);
requestSchema.index({ studentId: 1, status: 1 });

export const LegacyRequest = model('LegacyRequest', requestSchema);

export const RETURN_CONDITIONS = ['ok', 'damaged'] as const;

/**
 * Entrega de un objeto (L4). Una donación definitiva también deja registro de quién la
 * recibió, pero no tiene fecha de devolución. `dueDate` es un día (`AAAA-MM-DD`, hora de
 * Madrid): el préstamo vence al acabar ese día.
 */
const loanSchema = new Schema(
  {
    itemId: { type: Schema.Types.ObjectId, ref: 'LegacyItem', required: true },
    studentId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: LEGACY_KINDS, required: true },
    handedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    handedAt: { type: Date, required: true },
    dueDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    skipReason: { type: String, trim: true, maxlength: 300 },
    returnedAt: { type: Date },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    returnCondition: { type: String, enum: RETURN_CONDITIONS },
    note: { type: String, trim: true, maxlength: 300 },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

loanSchema.index({ studentId: 1, returnedAt: 1 });
loanSchema.index({ itemId: 1, returnedAt: 1 });

export type LegacyLoanDoc = InferSchemaType<typeof loanSchema> & { _id: Types.ObjectId };
export const LegacyLoan = model('LegacyLoan', loanSchema);

/** Cierra las peticiones pendientes de un objeto que ya no estará disponible. */
export async function closePendingRequests(itemId: Types.ObjectId, now: Date): Promise<void> {
  await LegacyRequest.updateMany(
    { itemId, status: 'pending' },
    { $set: { status: 'closed', resolvedAt: now } },
  );
}
