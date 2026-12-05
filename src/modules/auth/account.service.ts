import type { Types } from 'mongoose';
import { AppError, tooManyRequests } from '../../lib/errors.js';
import { attemptLimit, RATE_LIMITS, resetLimit } from '../../lib/rate-limit.js';
import { User } from '../users/model.js';
import { TOO_MANY_ATTEMPTS_MESSAGE } from './login.service.js';
import {
  checkPasswordPolicy,
  hashPassword,
  verifyPassword,
  type PasswordProblem,
  type PwnedCheckDeps,
} from './password.js';
import { createSession, revokeAllSessions, type SessionDeps } from './session.service.js';

export type AccountDeps = SessionDeps & PwnedCheckDeps;

const POLICY_MESSAGES: Record<PasswordProblem, string> = {
  TOO_SHORT: 'La contraseña debe tener al menos 12 caracteres',
  TOO_LONG: 'La contraseña no puede tener más de 128 caracteres',
  PWNED: 'Esa contraseña aparece en filtraciones conocidas. Elige otra',
};

/** Rechaza una contraseña nueva que no cumpla la política (400 `PASSWORD_<motivo>`). */
export async function assertPasswordPolicy(password: string, deps: PwnedCheckDeps): Promise<void> {
  const problem = await checkPasswordPolicy(password, deps);
  if (problem) throw new AppError(400, `PASSWORD_${problem}`, POLICY_MESSAGES[problem]);
}

/**
 * Cambia la contraseña tras comprobar la actual, cierra todas las sesiones del usuario
 * (incluidas las de otros dispositivos) y abre una nueva para quien hizo el cambio.
 * Los fallos de la contraseña actual cuentan como intentos de login de esa cuenta, para que
 * una sesión robada no sirva para adivinarla.
 */
export async function changePassword(
  userId: Types.ObjectId,
  passwords: { currentPassword: string; newPassword: string },
  deps: AccountDeps,
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const now = (deps.now ?? (() => new Date()))();
  const key = `password:user:${userId.toString()}`;
  // Se cuenta antes de comprobar, para que intentos simultáneos no se salten el límite.
  const limit = await attemptLimit(key, RATE_LIMITS.loginAccount, now);
  if (limit.limited) {
    throw tooManyRequests('TOO_MANY_ATTEMPTS', TOO_MANY_ATTEMPTS_MESSAGE, limit.retryAfterSeconds);
  }

  // La sesión acaba de comprobar que el usuario existe y está activo.
  const user = await User.findById(userId).select('+passwordHash').orFail();
  if (!(await verifyPassword(user.passwordHash, passwords.currentPassword))) {
    throw new AppError(400, 'WRONG_CURRENT_PASSWORD', 'La contraseña actual no es correcta');
  }

  // La actual es correcta: lo que falle a partir de aquí no es adivinar contraseñas.
  await resetLimit(key);
  await assertPasswordPolicy(passwords.newPassword, deps);
  user.passwordHash = await hashPassword(passwords.newPassword);
  await user.save();
  await revokeAllSessions(user._id);
  return createSession(user, deps);
}
