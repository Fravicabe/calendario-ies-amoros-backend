import { Schema, model, type InferSchemaType } from 'mongoose';
import { isIsoDate } from '../../lib/dates.js';
import { isSafeLink } from '../../lib/validators.js';

export const ENTRY_TYPES = ['exam', 'assignment', 'event', 'personal_note', 'group_note'] as const;
export const VISIBILITIES = ['course', 'teachers', 'private'] as const;
/** Exámenes y entregas: los que cuentan para la carga y exigen asignatura. */
export const GRADED_TYPES = ['exam', 'assignment'] as const;
/** Tipos entre los que se puede cambiar una entrada ya creada (p. ej. examen ↔ entrega). */
export const RETYPABLE_TYPES = ['exam', 'assignment', 'event'] as const;

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

const isoDate = {
  type: String,
  validate: { validator: isIsoDate, message: 'Fecha no válida' },
};

/**
 * Exámenes, entregas, eventos y notas comparten colección para pintar el calendario con
 * una sola consulta. `endDate` siempre está guardado (igual a `date` si es un solo día) para
 * buscar por rango sin casos especiales.
 */
const entrySchema = new Schema(
  {
    type: { type: String, enum: ENTRY_TYPES, required: true },
    title: { type: String, required: true, trim: true, minlength: 1, maxlength: 120 },
    // Texto plano: el frontend lo muestra escapado, nunca como HTML.
    description: { type: String, trim: true, maxlength: 2000 },
    date: { ...isoDate, required: true },
    endDate: { ...isoDate, required: true },
    time: { type: String, match: TIME_PATTERN },
    // Enlace a Aules, Moodle o un documento: solo https (el frontend lo abre en otra pestaña).
    link: { type: String, validate: { validator: isSafeLink, message: 'Enlace no válido' } },
    // Sin curso solo en notas personales.
    courseId: { type: Schema.Types.ObjectId, ref: 'Course' },
    subjectId: { type: Schema.Types.ObjectId, ref: 'Subject' },
    authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    visibility: { type: String, enum: VISIBILITIES, required: true },
    // Un profesor del curso puede ocultar una nota del grupo inadecuada.
    hidden: { type: Boolean, required: true, default: false },
    // Borrado lógico: el historial sigue apuntando a la entrada.
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

entrySchema.pre('validate', function () {
  if (this.endDate < this.date) this.invalidate('endDate', 'El final va antes del inicio');
});

entrySchema.index({ courseId: 1, date: 1 });
entrySchema.index({ authorId: 1, type: 1, date: 1 });

export type EntryFields = InferSchemaType<typeof entrySchema>;
export const Entry = model('Entry', entrySchema);

export const HISTORY_ACTIONS = ['create', 'update', 'delete', 'hide', 'unhide'] as const;
export type HistoryAction = (typeof HISTORY_ACTIONS)[number];

/** Campos que se registran en el historial. */
export const TRACKED_FIELDS = [
  'type',
  'title',
  'description',
  'date',
  'endDate',
  'time',
  'link',
  'visibility',
] as const;
export type TrackedField = (typeof TRACKED_FIELDS)[number];

const changeSchema = new Schema(
  {
    field: { type: String, enum: TRACKED_FIELDS, required: true },
    // `null`: el campo no tenía valor (o se quitó).
    from: { type: String, default: null },
    to: { type: String, default: null },
  },
  { _id: false },
);

/**
 * Quién creó, cambió o borró cada examen, entrega, evento o nota del grupo, y cuándo.
 * Las notas personales no se registran, para no guardar su contenido más veces de las
 * necesarias.
 */
const entryChangeSchema = new Schema(
  {
    entryId: { type: Schema.Types.ObjectId, ref: 'Entry', required: true },
    actorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    action: { type: String, enum: HISTORY_ACTIONS, required: true },
    changes: { type: [changeSchema], default: [] },
    at: { type: Date, required: true },
  },
  { versionKey: false },
);

entryChangeSchema.index({ entryId: 1, _id: 1 });

export type EntryChangeFields = InferSchemaType<typeof entryChangeSchema>;
export const EntryChange = model('EntryChange', entryChangeSchema, 'entry_history');
