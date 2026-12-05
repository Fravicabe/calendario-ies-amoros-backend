import { Schema, model, type InferSchemaType } from 'mongoose';

/** Valores por defecto de la especificación (P5/P7 y spec 002). */
export const DEFAULT_SETTINGS = {
  maxExamsPerWeek: 3,
  maxExamsPerDay: 2,
  maxItemsPerDay: 3,
  maxActiveLoans: 3,
} as const;

const limit = (def: number, min: number, max: number) => ({
  type: Number,
  required: true,
  default: def,
  min,
  max,
  validate: { validator: Number.isInteger, message: 'Debe ser un número entero' },
});

const settingsSchema = new Schema(
  {
    // Documento único: la clave fija impide que se cree un segundo.
    key: { type: String, required: true, default: 'global', enum: ['global'], immutable: true },
    maxExamsPerWeek: limit(DEFAULT_SETTINGS.maxExamsPerWeek, 1, 20),
    maxExamsPerDay: limit(DEFAULT_SETTINGS.maxExamsPerDay, 1, 10),
    maxItemsPerDay: limit(DEFAULT_SETTINGS.maxItemsPerDay, 1, 20),
    maxActiveLoans: limit(DEFAULT_SETTINGS.maxActiveLoans, 0, 20),
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

settingsSchema.index({ key: 1 }, { unique: true });

export type SettingsFields = InferSchemaType<typeof settingsSchema>;
export const Settings = model('Settings', settingsSchema);
