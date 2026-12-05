import { Schema, model, type InferSchemaType } from 'mongoose';

const sessionSchema = new Schema(
  {
    // Solo se guarda el hash del token: si se filtra la base de datos, no sirve para entrar.
    tokenHash: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    csrfToken: { type: String, required: true },
    // Caducidad absoluta. MongoDB borra la sesión al llegar (índice TTL).
    expiresAt: { type: Date, required: true },
    // Para la caducidad por inactividad.
    lastSeenAt: { type: Date, required: true },
  },
  { timestamps: true },
);

sessionSchema.index({ tokenHash: 1 }, { unique: true });
sessionSchema.index({ userId: 1 });
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type SessionFields = InferSchemaType<typeof sessionSchema>;
export const Session = model('Session', sessionSchema);
