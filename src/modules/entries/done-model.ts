import { Schema, model, type InferSchemaType } from 'mongoose';

/**
 * «Entrega hecha»: marca privada de cada persona. Solo la ve quien la puso: ni el
 * profesorado ni la administración la consultan, y no sale en estadísticas ni en el iCal.
 */
const entryDoneSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    entryId: { type: Schema.Types.ObjectId, ref: 'Entry', required: true },
    doneAt: { type: Date, required: true },
  },
  { toJSON: { versionKey: false } },
);

// Una marca por persona y entrada; también sirve para buscar las de un usuario.
entryDoneSchema.index({ userId: 1, entryId: 1 }, { unique: true });

export type EntryDoneFields = InferSchemaType<typeof entryDoneSchema>;
export const EntryDone = model('EntryDone', entryDoneSchema);
