import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * Un cambio de límites desde el panel: quién, cuándo y qué valores tenía antes y después.
 * Permite deshacer (P7) y saber quién cambió qué.
 */
const changeSchema = new Schema(
  {
    field: { type: String, required: true },
    from: { type: Number, required: true },
    to: { type: Number, required: true },
  },
  { _id: false },
);

const settingsChangeSchema = new Schema(
  {
    changedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    changes: { type: [changeSchema], required: true },
    at: { type: Date, required: true },
    undoneAt: { type: Date, default: null },
    undoneBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { versionKey: false },
);

// Para encontrar el último cambio sin deshacer.
settingsChangeSchema.index({ undoneAt: 1, at: -1 });

export type SettingsChangeFields = InferSchemaType<typeof settingsChangeSchema>;
export const SettingsChange = model('SettingsChange', settingsChangeSchema, 'settings_history');
