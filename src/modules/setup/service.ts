import { AppError } from '../../lib/errors.js';
import { eq } from '../../lib/mongo.js';
import {
  createInvitation,
  expirePendingInvitations,
  type InvitationDeps,
} from '../auth/invitation.service.js';
import { User, type Locale } from '../users/model.js';

/** ¿Queda por crear la primera cuenta de administración? */
export async function needsFirstAdmin(): Promise<boolean> {
  return !(await User.exists({ role: 'admin', status: 'active' }));
}

/**
 * Crea la primera cuenta de administración y devuelve su enlace de activación, sin enviar
 * correo (puede que el correo aún no esté configurado). Si ya se creó pero nadie la activó
 * (se perdió el enlace), se genera un enlace nuevo para la misma cuenta.
 * Deja de funcionar en cuanto hay una cuenta de administración activa.
 */
export async function createFirstAdmin(
  input: { name: string; email: string; locale: Locale },
  deps: InvitationDeps,
): Promise<{ link: string; expiresAt: Date }> {
  if (!(await needsFirstAdmin())) {
    throw new AppError(409, 'SETUP_DONE', 'La aplicación ya tiene una cuenta de administración');
  }

  const existing = await User.findOne({ email: eq(input.email) });
  if (existing && !(existing.role === 'admin' && existing.status === 'invited')) {
    throw new AppError(409, 'EMAIL_IN_USE', 'Ya hay una cuenta con ese correo');
  }
  const admin = existing ?? (await User.create({ ...input, role: 'admin', status: 'invited' }));

  const invitation = await createInvitation(admin, admin._id, deps, {
    send: false,
    skipLimit: true,
  });
  // Al pedir un enlace nuevo, el anterior deja de valer.
  if (existing) {
    const now = (deps.now ?? (() => new Date()))();
    await expirePendingInvitations(admin._id, now, invitation.invitationId);
  }
  return { link: invitation.link, expiresAt: invitation.expiresAt };
}
