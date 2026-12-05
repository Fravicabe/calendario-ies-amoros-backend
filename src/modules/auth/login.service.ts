import { hashToken } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { checkLimit, consumeLimit, RATE_LIMITS, resetLimit } from '../../lib/rate-limit.js';
import { User } from '../users/model.js';
import { getDummyHash, verifyPassword } from './password.js';
import { createSession, type AuthUser, type SessionDeps } from './session.service.js';

export interface LoginInput {
  email: string;
  password: string;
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

function tooManyAttempts(retryAfterSeconds: number): AppError {
  return new AppError(
    429,
    'TOO_MANY_ATTEMPTS',
    'Demasiados intentos. Espera unos minutos y vuelve a probar',
    { 'Retry-After': String(retryAfterSeconds) },
  );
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
 * 1. Si la cuenta o la IP han agotado los intentos, responde 429 sin mirar la contraseña.
 * 2. Siempre se ejecuta Argon2 (con un hash ficticio si no hay cuenta válida), para que el
 *    tiempo de respuesta no revele si el correo existe.
 * 3. Un fallo suma en ambos contadores; un acierto borra el de la cuenta.
 */
export async function login(input: LoginInput, deps: SessionDeps): Promise<LoginResult> {
  const now = (deps.now ?? (() => new Date()))();
  const email = input.email.trim().toLowerCase();
  const keys = loginLimitKeys(email, input.ip, deps.pepper);

  const [account, ip] = await Promise.all([
    checkLimit(keys.account, RATE_LIMITS.loginAccount, now),
    checkLimit(keys.ip, RATE_LIMITS.loginIp, now),
  ]);
  if (account.limited || ip.limited) {
    throw tooManyAttempts(Math.max(account.retryAfterSeconds, ip.retryAfterSeconds));
  }

  const user = await User.findOne({ email }).select('+passwordHash');
  const hash = user?.status === 'active' ? user.passwordHash : null;
  const valid = await verifyPassword(hash ?? (await getDummyHash()), input.password);

  if (!user || !hash || !valid) {
    await Promise.all([
      consumeLimit(keys.account, RATE_LIMITS.loginAccount, now),
      consumeLimit(keys.ip, RATE_LIMITS.loginIp, now),
    ]);
    throw invalidCredentials();
  }

  await resetLimit(keys.account);
  const session = await createSession(user, deps);
  return {
    user: { id: user._id, role: user.role, name: user.name, email: user.email },
    ...session,
  };
}
