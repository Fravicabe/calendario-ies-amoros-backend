import { Schema, model, type InferSchemaType } from 'mongoose';

/** Las invitaciones se borran solas 30 días después de crearse (usadas o no). */
export const INVITATION_RETENTION_SECONDS = 30 * 24 * 60 * 60;

const invitationSchema = new Schema(
  {
    tokenHash: { type: String, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    // Válida 7 días; se comprueba al activar.
    expiresAt: { type: Date, required: true },
    usedAt: { type: Date },
    sentAt: { type: Date },
    // Envíos por correo fallidos seguidos (esta invitación y las que la precedieron).
    sendFailures: { type: Number, min: 0, default: 0 },
    // El cron diario ya volvió a intentarlo con una invitación nueva.
    retriedAt: { type: Date },
  },
  { timestamps: true },
);

invitationSchema.index({ tokenHash: 1 }, { unique: true });
invitationSchema.index({ userId: 1 });
invitationSchema.index({ createdAt: 1 }, { expireAfterSeconds: INVITATION_RETENTION_SECONDS });

export type InvitationFields = InferSchemaType<typeof invitationSchema>;
export const Invitation = model('Invitation', invitationSchema);
