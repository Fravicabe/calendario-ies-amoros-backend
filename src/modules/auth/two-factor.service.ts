import { trusted, type Types } from 'mongoose';
import { hashToken } from '../../lib/crypto.js';
import { AppError, tooManyRequests } from '../../lib/errors.js';
import { attemptLimit, RATE_LIMITS, resetLimit } from '../../lib/rate-limit.js';
import { User, type Role } from '../users/model.js';
import { TOO_MANY_ATTEMPTS_MESSAGE } from './login.service.js';
import { verifyPassword } from './password.js';
import type { SessionDeps } from './session.service.js';
import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  otpauthUri,
  RECOVERY_CODE_PATTERN,
  verifyTotp,
} from './totp.js';

export const TOTP_ISSUER = 'Calendario IES Amorós';

/** El alumnado no lo necesita: no ve datos de otras personas ni administra nada. */
export const canUseTwoFactor = (role: Role) => role !== 'student';

interface StoredTotp {
  secretEnc: string;
  enabledAt?: Date | null | undefined;
  lastStep?: number | null | undefined;
  recovery?: string[] | null | undefined;
}

const nowOf = (deps: SessionDeps) => (deps.now ?? (() => new Date()))();

const tooManyAttempts = (seconds: number) =>
  tooManyRequests('TOO_MANY_ATTEMPTS', TOO_MANY_ATTEMPTS_MESSAGE, seconds);

export const invalidCode = () =>
  new AppError(400, 'INVALID_CODE', 'El código no es correcto o ya se ha usado');

/** Contador de intentos de códigos de cada cuenta: 5 cada 15 minutos, como el login. */
export const codeLimitKey = (userId: Types.ObjectId) => `2fa:user:${userId.toString()}`;

async function loadTotp(userId: Types.ObjectId): Promise<StoredTotp | undefined> {
  const user = await User.findById(userId).select('+totp').lean<{ totp?: StoredTotp }>();
  return user?.totp ?? undefined;
}

/** Comprueba la contraseña actual con el mismo contador que el cambio de contraseña. */
async function checkPassword(userId: Types.ObjectId, password: string, now: Date): Promise<void> {
  const key = `password:user:${userId.toString()}`;
  const limit = await attemptLimit(key, RATE_LIMITS.loginAccount, now);
  if (limit.limited) throw tooManyAttempts(limit.retryAfterSeconds);
  const user = await User.findById(userId).select('+passwordHash').orFail();
  if (!(await verifyPassword(user.passwordHash, password))) {
    throw new AppError(400, 'WRONG_CURRENT_PASSWORD', 'La contraseña actual no es correcta');
  }
  await resetLimit(key);
}

export async function twoFactorStatus(
  userId: Types.ObjectId,
): Promise<{ enabled: boolean; recoveryCodesLeft: number }> {
  const totp = await loadTotp(userId);
  const enabled = Boolean(totp?.enabledAt);
  return { enabled, recoveryCodesLeft: enabled ? (totp?.recovery?.length ?? 0) : 0 };
}

/**
 * Paso 1: con la contraseña actual, crea un secreto nuevo (aún sin activar) y devuelve el
 * enlace para la aplicación de autenticación. Repetirlo sustituye el secreto pendiente.
 */
export async function startTwoFactorSetup(
  user: { id: Types.ObjectId; role: Role; email: string },
  password: string,
  deps: SessionDeps,
): Promise<{ secret: string; otpauthUri: string }> {
  if (!canUseTwoFactor(user.role)) {
    throw new AppError(403, 'FORBIDDEN', 'No tienes permiso para hacer esto');
  }
  await checkPassword(user.id, password, nowOf(deps));
  if ((await loadTotp(user.id))?.enabledAt) {
    throw new AppError(409, 'TWO_FACTOR_ENABLED', 'La verificación en dos pasos ya está activada');
  }
  const secret = generateTotpSecret();
  await User.updateOne(
    { _id: user.id },
    { $set: { totp: { secretEnc: encryptSecret(secret, deps.pepper) } } },
  );
  return { secret, otpauthUri: otpauthUri(secret, user.email, TOTP_ISSUER) };
}

/** Paso 2: un código correcto de la aplicación activa el doble factor y da los de recuperación. */
export async function enableTwoFactor(
  userId: Types.ObjectId,
  code: string,
  deps: SessionDeps,
): Promise<{ recoveryCodes: string[] }> {
  const now = nowOf(deps);
  const limit = await attemptLimit(codeLimitKey(userId), RATE_LIMITS.loginAccount, now);
  if (limit.limited) throw tooManyAttempts(limit.retryAfterSeconds);

  const totp = await loadTotp(userId);
  if (!totp || totp.enabledAt) {
    throw new AppError(409, 'TWO_FACTOR_NOT_PENDING', 'Empieza de nuevo la activación');
  }
  const step = verifyTotp(decryptSecret(totp.secretEnc, deps.pepper), code, now);
  if (step === null) throw invalidCode();

  const recoveryCodes = generateRecoveryCodes();
  // Solo se activa si nadie ha cambiado el secreto entretanto (otra pestaña, por ejemplo).
  const result = await User.updateOne(
    {
      _id: userId,
      'totp.secretEnc': totp.secretEnc,
      'totp.enabledAt': trusted({ $exists: false }),
    },
    {
      $set: {
        'totp.enabledAt': now,
        'totp.lastStep': step,
        'totp.recovery': recoveryCodes.map((c) => hashToken(c, deps.pepper)),
      },
    },
  );
  if (result.modifiedCount !== 1) {
    throw new AppError(409, 'TWO_FACTOR_NOT_PENDING', 'Empieza de nuevo la activación');
  }
  await resetLimit(codeLimitKey(userId));
  return { recoveryCodes };
}

/**
 * Gasta un código: uno de la aplicación (que no se haya usado ya) o uno de recuperación (que
 * se borra). Las dos actualizaciones son condicionales y atómicas: dos peticiones simultáneas
 * con el mismo código no entran las dos.
 */
export async function consumeSecondFactor(
  userId: Types.ObjectId,
  totp: StoredTotp,
  code: string,
  deps: SessionDeps,
): Promise<boolean> {
  const clean = code.trim().toLowerCase();
  if (RECOVERY_CODE_PATTERN.test(clean)) {
    const hash = hashToken(clean, deps.pepper);
    const result = await User.updateOne(
      { _id: userId, 'totp.recovery': hash },
      { $pull: { 'totp.recovery': hash } },
    );
    return result.modifiedCount === 1;
  }
  const step = verifyTotp(
    decryptSecret(totp.secretEnc, deps.pepper),
    clean,
    nowOf(deps),
    totp.lastStep ?? -1,
  );
  if (step === null) return false;
  const result = await User.updateOne(
    // `lastStep` siempre existe una vez activado (se fija al confirmar el primer código).
    { _id: userId, 'totp.lastStep': trusted({ $lt: step }) },
    { $set: { 'totp.lastStep': step } },
  );
  return result.modifiedCount === 1;
}

/** Comprueba un código con su propio límite de intentos. Lanza si no vale. */
export async function requireSecondFactor(
  userId: Types.ObjectId,
  totp: StoredTotp,
  code: string,
  deps: SessionDeps,
): Promise<void> {
  const limit = await attemptLimit(codeLimitKey(userId), RATE_LIMITS.loginAccount, nowOf(deps));
  if (limit.limited) throw tooManyAttempts(limit.retryAfterSeconds);
  if (!(await consumeSecondFactor(userId, totp, code, deps))) throw invalidCode();
  await resetLimit(codeLimitKey(userId));
}

/** Desactivarlo pide la contraseña y un código: una sesión abierta no basta para quitarlo. */
export async function disableTwoFactor(
  userId: Types.ObjectId,
  input: { password: string; code: string },
  deps: SessionDeps,
): Promise<void> {
  await checkPassword(userId, input.password, nowOf(deps));
  const totp = await loadTotp(userId);
  if (!totp?.enabledAt) {
    throw new AppError(409, 'TWO_FACTOR_DISABLED', 'La verificación en dos pasos no está activada');
  }
  await requireSecondFactor(userId, totp, input.code, deps);
  await User.updateOne({ _id: userId }, { $unset: { totp: 1 } });
}

/**
 * La administración lo quita de una cuenta del personal que ha perdido el móvil y sus códigos
 * de recuperación. La persona tendrá que volver a activarlo.
 */
export async function resetTwoFactor(targetId: Types.ObjectId): Promise<void> {
  const result = await User.updateOne(
    { _id: targetId, role: trusted({ $ne: 'student' }) },
    { $unset: { totp: 1 } },
  );
  if (result.matchedCount !== 1) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
}
