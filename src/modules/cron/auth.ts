import { createHash, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import { AppError } from '../../lib/errors.js';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Vercel Cron llama con `Authorization: Bearer <CRON_SECRET>`. Se compara en tiempo
 * constante (con los hashes, que tienen siempre la misma longitud). Cualquier otra cosa: 401.
 */
export function requireCronSecret(secret: string): RequestHandler {
  const expected = digest(`Bearer ${secret}`);
  return (req, _res, next) => {
    const received = digest(req.get('authorization') ?? '');
    if (!timingSafeEqual(received, expected)) {
      throw new AppError(401, 'UNAUTHENTICATED', 'Credenciales no válidas');
    }
    next();
  };
}
