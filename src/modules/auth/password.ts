import { createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { Logger } from 'pino';

/** Parámetros mínimos de OWASP para Argon2id: 19 MiB, 2 iteraciones, 1 hilo. */
const ARGON2ID = 2;
const ARGON2_OPTIONS = { algorithm: ARGON2ID, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const PASSWORD_MIN_LENGTH = 12;
/** Límite superior para que nadie bloquee el servidor con contraseñas gigantes. */
export const PASSWORD_MAX_LENGTH = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string | null | undefined,
  password: string,
): Promise<boolean> {
  // Una cuenta sin contraseña (invitación sin activar) nunca da acceso.
  if (!passwordHash) return false;
  try {
    return await verify(passwordHash, password);
  } catch {
    // Un hash corrupto o con otro formato nunca da acceso.
    return false;
  }
}

/**
 * Hash ficticio con los mismos parámetros. El login lo verifica cuando el usuario no existe
 * para tardar lo mismo que con uno real y no revelar qué correos están registrados.
 */
let dummyHash: Promise<string> | undefined;
export function getDummyHash(): Promise<string> {
  dummyHash ??= hashPassword('contrasena-ficticia-para-igualar-tiempos');
  return dummyHash;
}

export type PasswordProblem = 'TOO_SHORT' | 'TOO_LONG' | 'PWNED';

export interface PwnedCheckDeps {
  fetch: typeof globalThis.fetch;
  logger: Pick<Logger, 'warn'>;
  timeoutMs?: number;
}

const HIBP_RANGE_URL = 'https://api.pwnedpasswords.com/range/';

/**
 * ¿Aparece la contraseña en filtraciones conocidas? Usa k-anonimato: solo se envían los
 * 5 primeros caracteres del SHA-1, nunca la contraseña ni su hash completo.
 * Si el servicio no responde, se deja pasar y se registra un aviso (no bloquear el alta).
 */
export async function isPwnedPassword(password: string, deps: PwnedCheckDeps): Promise<boolean> {
  // SHA-1 lo exige la API de rangos de HIBP. No es almacenamiento: las contraseñas se guardan
  // con Argon2id (hashPassword). Solo sale del servidor el prefijo de 5 caracteres.
  const sha1 = createHash('sha1').update(password).digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const response = await deps.fetch(`${HIBP_RANGE_URL}${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: AbortSignal.timeout(deps.timeoutMs ?? 3000),
    });
    if (!response.ok) throw new Error(`HIBP respondió ${String(response.status)}`);
    const body = await response.text();
    return body.split('\n').some((line) => {
      const [candidate, count] = line.trim().split(':');
      return candidate === suffix && Number(count) > 0;
    });
  } catch (error) {
    deps.logger.warn({ err: error }, 'No se pudo consultar Have I Been Pwned');
    return false;
  }
}

/** Comprueba la política de contraseñas. Devuelve el primer problema o `null`. */
export async function checkPasswordPolicy(
  password: string,
  deps: PwnedCheckDeps,
): Promise<PasswordProblem | null> {
  if (password.length < PASSWORD_MIN_LENGTH) return 'TOO_SHORT';
  if (password.length > PASSWORD_MAX_LENGTH) return 'TOO_LONG';
  if (await isPwnedPassword(password, deps)) return 'PWNED';
  return null;
}
