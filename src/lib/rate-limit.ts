import { trusted } from 'mongoose';
import { isDuplicateKeyError } from './mongo.js';
import { RateLimit } from './rate-limit.model.js';

/** Un límite: como mucho `limit` intentos por ventana de `windowMs`. */
export interface RateLimitRule {
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;

/**
 * Límites del plan técnico. Los contadores viven en MongoDB porque en Vercel cada petición
 * puede ir a una instancia distinta y un contador en memoria no protegería.
 */
export const RATE_LIMITS = {
  /** Fallos de login por cuenta (aunque la cuenta no exista, para no revelarlo). */
  loginAccount: { limit: 5, windowMs: 15 * MINUTE },
  /**
   * Fallos de login por IP, para frenar ataques que prueban muchas cuentas. Holgado porque
   * todo el alumnado del centro puede salir a Internet por la misma IP (red de la Conselleria).
   */
  loginIp: { limit: 60, windowMs: 15 * MINUTE },
  /**
   * Peticiones a la API por IP y minuto: frena abusos y ataques de denegación de servicio.
   * Como el de login, contempla que un aula entera comparta IP.
   */
  apiRequestsPerIp: { limit: 600, windowMs: MINUTE },
  /**
   * Gestión del alumnado (admitir, retirar, listar, reenviar) por IP y minuto. Más estricto
   * que el general porque admitir y reenviar envían correos.
   */
  studentManagementPerIp: { limit: 60, windowMs: MINUTE },
  /** Invitaciones enviadas por cada profesor al día. */
  invitationsPerTeacher: { limit: 200, windowMs: 24 * 60 * MINUTE },
  /** Intentos de la primera configuración por IP y hora: frena que se adivine `SETUP_SECRET`. */
  setupPerIp: { limit: 10, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

export interface RateLimitState {
  /** Intentos en la ventana actual. */
  count: number;
  /** Cuándo se abre una ventana nueva. */
  resetAt: Date;
}

export interface RateLimitStatus {
  limited: boolean;
  /** Segundos hasta que se abre una ventana nueva (0 si no hay bloqueo). */
  retryAfterSeconds: number;
}

/** ¿Se ha agotado ya el límite? No suma ningún intento. */
export async function checkLimit(
  key: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<RateLimitStatus> {
  const entry = await RateLimit.findOne({ key }).lean();
  // El índice TTL borra las entradas caducadas con hasta un minuto de retraso: se ignoran aquí.
  if (!entry || entry.resetAt <= now || entry.count < rule.limit) {
    return { limited: false, retryAfterSeconds: 0 };
  }
  return {
    limited: true,
    retryAfterSeconds: Math.ceil((entry.resetAt.getTime() - now.getTime()) / 1000),
  };
}

/**
 * Suma el intento **antes** de hacerlo y dice si se pasa del límite. Al ser una sola
 * operación atómica, muchas peticiones simultáneas no pueden colarse todas a la vez entre
 * la comprobación y la suma (lo que sí permitiría `checkLimit` + `consumeLimit`).
 * Los intentos bloqueados también suman, pero no alargan la ventana.
 */
export async function attemptLimit(
  key: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<RateLimitStatus> {
  const { count, resetAt } = await consumeLimit(key, rule, now);
  if (count <= rule.limit) return { limited: false, retryAfterSeconds: 0 };
  return {
    limited: true,
    retryAfterSeconds: Math.max(1, Math.ceil((resetAt.getTime() - now.getTime()) / 1000)),
  };
}

/** Suma un intento en una sola operación atómica; si la ventana ha caducado, abre otra. */
async function increment(key: string, rule: RateLimitRule, now: Date): Promise<RateLimitState> {
  const windowOpen = { $gt: ['$resetAt', now] };
  const entry = await RateLimit.findOneAndUpdate(
    { key },
    [
      {
        $set: {
          count: { $cond: [windowOpen, { $add: ['$count', 1] }, 1] },
          resetAt: { $cond: [windowOpen, '$resetAt', new Date(now.getTime() + rule.windowMs)] },
        },
      },
    ],
    { upsert: true, returnDocument: 'after', updatePipeline: true, lean: true },
  );
  if (!entry) throw new Error('El contador de intentos no se pudo actualizar');
  return { count: entry.count, resetAt: entry.resetAt };
}

/**
 * Suma un intento sin carreras entre instancias y devuelve el estado de la ventana actual.
 * Si la ventana anterior ha caducado o no existe, empieza una nueva con el contador a 1.
 */
export async function consumeLimit(
  key: string,
  rule: RateLimitRule,
  now: Date = new Date(),
): Promise<RateLimitState> {
  try {
    return await increment(key, rule, now);
  } catch (error) {
    // Dos upserts simultáneos de una clave nueva: uno la crea y el otro reintenta sobre ella.
    if (isDuplicateKeyError(error)) return increment(key, rule, now);
    throw error;
  }
}

/** Resta un intento (lo usa express-rate-limit si decide no contar una petición). */
export async function decrementLimit(key: string): Promise<void> {
  // `trusted`: el operador es nuestro, no del cliente (sanitizeFilter lo bloquearía).
  await RateLimit.updateOne({ key, count: trusted({ $gt: 0 }) }, { $inc: { count: -1 } });
}

/** Borra el contador, por ejemplo tras un login correcto. */
export async function resetLimit(key: string): Promise<void> {
  await RateLimit.deleteOne({ key });
}
