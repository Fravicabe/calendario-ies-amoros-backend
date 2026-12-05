import type { Request } from 'express';
import type { z } from 'zod';
import { AppError } from './errors.js';

/** Valida el cuerpo con Zod. Si no cumple, 400 sin repetir lo que envió el cliente. */
export function parseBody<T extends z.ZodType>(schema: T, body: unknown): z.infer<T> {
  const result = schema.safeParse(body);
  if (!result.success) throw new AppError(400, 'VALIDATION_ERROR', 'Datos no válidos');
  return result.data;
}

/** IP del cliente. Con `trust proxy` es la que ve el proxy de Vercel, no la que dice el cliente. */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? 'desconocida';
}

/** Valida los parámetros de la URL (`?a=b`). Mismo tratamiento de errores que el cuerpo. */
export function parseQuery<T extends z.ZodType>(schema: T, query: unknown): z.infer<T> {
  return parseBody(schema, query);
}
