import { Schema, model, type InferSchemaType } from 'mongoose';
import { isIsoDate } from '../../lib/dates.js';
import { isAcademicYear } from '../../lib/validators.js';

export const SCOPES = ['national', 'regional', 'local', 'school'] as const;
export const DAY_SOURCES = ['official', 'manual'] as const;
export type Scope = (typeof SCOPES)[number];
export type DaySource = (typeof DAY_SOURCES)[number];

const isoDate = {
  type: String,
  required: true,
  validate: { validator: isIsoDate, message: 'Fecha no válida' },
};

const nonLectiveDaySchema = new Schema(
  {
    from: isoDate,
    // Igual que `from` si es un solo día.
    to: isoDate,
    name: {
      es: { type: String, required: true, trim: true, maxlength: 100 },
      ca: { type: String, trim: true, maxlength: 100 },
      en: { type: String, trim: true, maxlength: 100 },
    },
    scope: { type: String, enum: SCOPES, required: true },
    // `official`: precargado desde la fuente oficial; `manual`: lo añadió la administración.
    source: { type: String, enum: DAY_SOURCES, required: true },
    reference: { type: String, maxlength: 500 },
    // Quién añadió un día manual (profesorado o administración).
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  // Cada día tiene su `_id` para poder quitarlo suelto.
);

const schoolCalendarFields = {
  academicYear: {
    type: String,
    required: true,
    validate: { validator: isAcademicYear, message: 'Curso académico no válido' },
  },
  startDate: isoDate,
  endDate: isoDate,
  nonLectiveDays: { type: [nonLectiveDaySchema], default: [] },
};

const schoolCalendarSchema = new Schema(
  { ...schoolCalendarFields, updatedBy: { type: Schema.Types.ObjectId, ref: 'User' } },
  { timestamps: true, toJSON: { versionKey: false } },
);
schoolCalendarSchema.index({ academicYear: 1 }, { unique: true });

export type SchoolCalendarFields = InferSchemaType<typeof schoolCalendarSchema>;
export const SchoolCalendar = model('SchoolCalendar', schoolCalendarSchema, 'school_calendars');

/** Copia del calendario antes de cada cambio, para poder deshacerlo (P7). */
const schoolCalendarVersionSchema = new Schema(
  {
    academicYear: { type: String, required: true },
    // `null`: antes del cambio no había calendario.
    previous: {
      type: new Schema(
        {
          startDate: String,
          endDate: String,
          nonLectiveDays: [nonLectiveDaySchema],
        },
        { _id: false },
      ),
      default: null,
    },
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    at: { type: Date, required: true },
    undoneAt: { type: Date, default: null },
  },
  { versionKey: false },
);
schoolCalendarVersionSchema.index({ academicYear: 1, undoneAt: 1, at: -1 });

export const SchoolCalendarVersion = model(
  'SchoolCalendarVersion',
  schoolCalendarVersionSchema,
  'school_calendar_history',
);
