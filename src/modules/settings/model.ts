import { Schema, model, type InferSchemaType } from 'mongoose';

/** Valores por defecto de la especificación (P5/P7 y spec 002). */
export const DEFAULT_SETTINGS = {
  maxExamsPerWeek: 3,
  maxExamsPerDay: 2,
  maxItemsPerDay: 3,
  maxActiveLoans: 3,
} as const;

/** Valores permitidos de cada límite. Los comparten el modelo y la validación de la API. */
export const SETTINGS_RANGES = {
  maxExamsPerWeek: { min: 1, max: 20 },
  maxExamsPerDay: { min: 1, max: 10 },
  maxItemsPerDay: { min: 1, max: 20 },
  maxActiveLoans: { min: 0, max: 20 },
} as const satisfies Record<keyof typeof DEFAULT_SETTINGS, { min: number; max: number }>;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;
export const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS) as SettingKey[];

const limit = (key: SettingKey) => {
  const def: number = DEFAULT_SETTINGS[key];
  const { min, max } = SETTINGS_RANGES[key];
  return {
    type: Number,
    required: true,
    default: def,
    min,
    max,
    validate: { validator: Number.isInteger, message: 'Debe ser un número entero' },
  };
};

const settingsSchema = new Schema(
  {
    // Documento único: la clave fija impide que se cree un segundo.
    key: { type: String, required: true, default: 'global', enum: ['global'], immutable: true },
    maxExamsPerWeek: limit('maxExamsPerWeek'),
    maxExamsPerDay: limit('maxExamsPerDay'),
    maxItemsPerDay: limit('maxItemsPerDay'),
    maxActiveLoans: limit('maxActiveLoans'),
    updatedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true, toJSON: { versionKey: false } },
);

settingsSchema.index({ key: 1 }, { unique: true });

export type SettingsFields = InferSchemaType<typeof settingsSchema>;
export const Settings = model('Settings', settingsSchema);
