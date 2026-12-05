import { rateLimit, type IncrementResponse, type Store } from 'express-rate-limit';
import type { RequestHandler } from 'express';
import { hashToken } from './crypto.js';
import { AppError } from './errors.js';
import { consumeLimit, decrementLimit, resetLimit, type RateLimitRule } from './rate-limit.js';

/**
 * Almacén de `express-rate-limit` sobre la colección de límites de MongoDB, compartido por
 * todas las instancias de Vercel. Las IPs se guardan con HMAC, nunca en claro.
 */
export class MongoRateLimitStore implements Store {
  constructor(
    private readonly rule: RateLimitRule,
    private readonly pepper: string,
    /** Lo lee `express-rate-limit` para no confundir dos limitadores en la misma petición. */
    readonly prefix = 'req:ip:',
  ) {}

  private keyFor(clientKey: string): string {
    return `${this.prefix}${hashToken(clientKey, this.pepper)}`;
  }

  async increment(clientKey: string): Promise<IncrementResponse> {
    const { count, resetAt } = await consumeLimit(this.keyFor(clientKey), this.rule);
    return { totalHits: count, resetTime: resetAt };
  }

  async decrement(clientKey: string): Promise<void> {
    await decrementLimit(this.keyFor(clientKey));
  }

  async resetKey(clientKey: string): Promise<void> {
    await resetLimit(this.keyFor(clientKey));
  }
}

/**
 * Límite general de peticiones por IP. Responde 429 `TOO_MANY_REQUESTS` con las cabeceras
 * estándar `RateLimit` y `Retry-After`.
 */
export function createRequestLimiter(
  rule: RateLimitRule,
  pepper: string,
  /** Prefijo del contador: cada limitador debe tener el suyo para no sumar en el mismo. */
  keyPrefix = 'req:ip:',
): RequestHandler {
  return rateLimit({
    windowMs: rule.windowMs,
    limit: rule.limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    store: new MongoRateLimitStore(rule, pepper, keyPrefix),
    handler: (_req, _res, next) => {
      next(new AppError(429, 'TOO_MANY_REQUESTS', 'Demasiadas peticiones. Espera un momento'));
    },
  });
}
