import { trusted, type Types } from 'mongoose';
import type { Logger } from 'pino';
import { generateLinkToken, hashToken } from '../../lib/crypto.js';
import { AppError, tooManyRequests } from '../../lib/errors.js';
import type { Mailer } from '../../lib/mailer.js';
import { attemptLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { User, type Locale } from '../users/model.js';
import { assertPasswordPolicy, type AccountDeps } from './account.service.js';
import { invitationEmail } from './invitation-email.js';
import { Invitation } from './invitation.model.js';
import { hashPassword } from './password.js';
import { createSession, toAuthUser, type SessionDeps } from './session.service.js';
import type { LoginResult } from './login.service.js';

/** Un enlace de invitación vale 7 días. */
export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface InvitationDeps extends SessionDeps {
  /** Origen del frontend: el enlace apunta a su página de activación. */
  appOrigin: string;
  mailer: Mailer;
  logger: Pick<Logger, 'warn'>;
}

export interface InvitationResult {
  invitationId: Types.ObjectId;
  /** Enlace con el token: el profesor puede copiarlo o mostrarlo como QR si el correo falla. */
  link: string;
  expiresAt: Date;
  sent: boolean;
}

export const invitationLimitKey = (createdBy: Types.ObjectId) =>
  `invitations:user:${createdBy.toString()}`;

/**
 * Crea una invitación de un solo uso y la envía por correo. En la base de datos solo queda
 * el HMAC del token. El token va en el fragmento (`#`) del enlace: el navegador no lo manda
 * al servidor del frontend ni aparece en sus logs.
 * Si el correo falla, la invitación sigue siendo válida y se devuelve `sent: false`.
 */
export async function createInvitation(
  user: { _id: Types.ObjectId; name: string; email: string; locale: Locale },
  createdBy: Types.ObjectId,
  deps: InvitationDeps,
  /** `false`: no envía el correo; el enlace se entrega a mano (por ejemplo, con un QR). */
  options: {
    send?: boolean;
    /** Reintento automático: no gasta el cupo diario del profesor. */
    skipLimit?: boolean;
    /** Fallos de envío acumulados por las invitaciones anteriores del mismo usuario. */
    previousFailures?: number;
  } = {},
): Promise<InvitationResult> {
  const now = (deps.now ?? (() => new Date()))();
  if (!options.skipLimit) {
    const key = invitationLimitKey(createdBy);
    const limit = await attemptLimit(key, RATE_LIMITS.invitationsPerTeacher, now);
    if (limit.limited) {
      throw tooManyRequests(
        'TOO_MANY_INVITATIONS',
        'Has enviado demasiadas invitaciones hoy. Prueba mañana',
        limit.retryAfterSeconds,
      );
    }
  }

  const token = generateLinkToken();
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
  const invitation = await Invitation.create({
    tokenHash: hashToken(token, deps.pepper),
    userId: user._id,
    createdBy,
    expiresAt,
  });
  const link = `${deps.appOrigin}/activar#${token}`;

  let sent = false;
  try {
    if (options.send !== false) {
      await deps.mailer.send(invitationEmail(user, link, expiresAt));
      sent = true;
    }
  } catch (error) {
    // Nunca se registra el enlace: contiene el token.
    deps.logger.warn(
      { err: error, invitationId: invitation._id },
      'No se pudo enviar la invitación por correo',
    );
    invitation.sendFailures = (options.previousFailures ?? 0) + 1;
    await invitation.save();
  }
  if (sent) {
    invitation.sentAt = now;
    await invitation.save();
  }

  return { invitationId: invitation._id, link, expiresAt, sent };
}

/**
 * Anula los enlaces pendientes de un usuario salvo `except` (al reenviar, solo vale el último).
 * Se marcan como caducados en lugar de borrarlos para conservar el registro.
 */
export async function expirePendingInvitations(
  userId: Types.ObjectId,
  now: Date,
  except: Types.ObjectId,
): Promise<void> {
  await Invitation.updateMany(
    { userId, _id: trusted({ $ne: except }), usedAt: null, expiresAt: trusted({ $gt: now }) },
    { $set: { expiresAt: now } },
  );
}

/** Mismo error si el token no existe, ya se usó, caducó o la cuenta no está pendiente. */
function invalidInvitation(): AppError {
  return new AppError(
    400,
    'INVALID_INVITATION',
    'El enlace de invitación no es válido o ha caducado. Pide uno nuevo a tu profesor',
  );
}

/**
 * Activa la cuenta con la contraseña elegida (y, si lo indica, su nombre real) y abre sesión.
 * 1. Se comprueba la política antes de gastar el token, para poder reintentar.
 * 2. El token se marca como usado en una sola operación atómica: dos peticiones
 *    simultáneas no pueden activar la cuenta dos veces.
 */
export async function activateAccount(
  input: { token: string; password: string; name?: string | undefined },
  deps: AccountDeps,
): Promise<LoginResult> {
  const now = (deps.now ?? (() => new Date()))();
  await assertPasswordPolicy(input.password, deps);

  const invitation = await Invitation.findOneAndUpdate(
    {
      tokenHash: hashToken(input.token, deps.pepper),
      usedAt: null,
      expiresAt: trusted({ $gt: now }),
    },
    { $set: { usedAt: now } },
  );
  if (!invitation) throw invalidInvitation();

  const user = await User.findOne({ _id: invitation.userId, status: 'invited' });
  if (!user) throw invalidInvitation();

  user.passwordHash = await hashPassword(input.password);
  user.status = 'active';
  if (input.name) user.name = input.name;
  await user.save();

  const session = await createSession(user, deps);
  return { user: toAuthUser(user), ...session };
}
