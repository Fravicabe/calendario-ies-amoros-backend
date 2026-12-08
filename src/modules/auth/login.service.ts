import { hashToken } from '../../lib/crypto.js';
import { AppError, tooManyRequests } from '../../lib/errors.js';
import { attemptLimit, decrementLimit, RATE_LIMITS, resetLimit } from '../../lib/rate-limit.js';
import { User } from '../users/model.js';
import { getDummyHash, verifyPassword } from './password.js';
import { requireSecondFactor } from './two-factor.service.js';
import { createSession, toAuthUser, type AuthUser, type SessionDeps } from './session.service.js';

export interface LoginInput {
  email: string;
  password: string;
  /** Código de la aplicación de autenticación o de recuperación, si la cuenta tiene 2FA. */
  code?: string | undefined;
  /** IP del cliente (Express la obtiene de confianza gracias a `trust proxy`). */
  ip: string;
}

export interface LoginResult {
  user: AuthUser;
  token: string;
  csrfToken: string;
  expiresAt: Date;
}

/**
 * Mismo error para correo inexistente, contraseña incorrecta, invitación sin activar o
 * cuenta desactivada: así no se puede averiguar qué correos tienen cuenta.
 */
export function invalidCredentials(): AppError {
  return new AppError(401, 'INVALID_CREDENTIALS', 'Correo o contraseña incorrectos');
}

export const TOO_MANY_ATTEMPTS_MESSAGE =
  'Demasiados intentos. Espera unos minutos y vuelve a probar';

function tooManyAttempts(retryAfterSeconds: number): AppError {
  return tooManyRequests('TOO_MANY_ATTEMPTS', TOO_MANY_ATTEMPTS_MESSAGE, retryAfterSeconds);
}

/**
 * Claves de los contadores. Se guardan con HMAC para que la colección de límites no
 * contenga correos ni IPs en claro.
 */
export function loginLimitKeys(email: string, ip: string, pepper: string) {
  return {
    account: `login:account:${hashToken(email, pepper)}`,
    ip: `login:ip:${hashToken(ip, pepper)}`,
  };
}

/**
 * Comprueba credenciales y crea la sesión.
 * 1. Cada intento suma, de forma atómica, en el contador de la cuenta y en el de la IP antes
 *    de mirar la contraseña. Si alguno se pasa del límite, 429 sin mirarla: ni con muchas
 *    peticiones simultáneas se prueban más contraseñas de las permitidas.
 * 2. Siempre se ejecuta Argon2 (con un hash ficticio si no hay cuenta válida), para que el
 *    tiempo de respuesta no revele si el correo existe.
 * 3. Un acierto borra el contador de la cuenta y devuelve su intento a la IP: solo cuentan
 *    los fallos.
 */
export async function login(input: LoginInput, deps: SessionDeps): Promise<LoginResult> {
  const now = (deps.now ?? (() => new Date()))();
  const email = input.email.trim().toLowerCase();
  const keys = loginLimitKeys(email, input.ip, deps.pepper);

  const [account, ip] = await Promise.all([
    attemptLimit(keys.account, RATE_LIMITS.loginAccount, now),
    attemptLimit(keys.ip, RATE_LIMITS.loginIp, now),
  ]);
  if (account.limited || ip.limited) {
    throw tooManyAttempts(Math.max(account.retryAfterSeconds, ip.retryAfterSeconds));
  }

  const user = await User.findOne({ email }).select('+passwordHash +totp');
  const hash = user?.status === 'active' ? user.passwordHash : null;
  const valid = await verifyPassword(hash ?? (await getDummyHash()), input.password);

  if (!user || !hash || !valid) throw invalidCredentials();

  // 4. Con verificación en dos pasos, la contraseña sola no basta. Sin código se pide (y el
  //    intento sigue contando hasta que se entra); con código, este tiene su propio límite.
  if (user.totp?.enabledAt) {
    if (!input.code) {
      throw new AppError(
        401,
        'TWO_FACTOR_REQUIRED',
        'Escribe el código de tu aplicación de autenticación',
      );
    }
    await requireSecondFactor(user._id, user.totp, input.code, deps).catch((error: unknown) => {
      // Un código incorrecto al entrar es un 401, como una contraseña incorrecta.
      if (error instanceof AppError && error.code === 'INVALID_CODE') {
        throw new AppError(401, 'INVALID_CODE', error.message);
      }
      throw error;
    });
  }

  await Promise.all([resetLimit(keys.account), decrementLimit(keys.ip)]);
  const session = await createSession(user, deps);
  return { user: toAuthUser(user), ...session };
}
