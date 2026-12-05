import { Types } from 'mongoose';
import { z } from './zod.js';
import { AppError } from './errors.js';

/** Identificador de MongoDB (24 caracteres hexadecimales). */
export const objectIdSchema = z
  .string()
  .regex(/^[a-f0-9]{24}$/i)
  .openapi({ example: '665f1c2a9b1e8a0012345678' });

/** Lista sin repetidos de identificadores, como cadenas. */
export const uniqueIds = (ids: readonly string[]) => [
  ...new Set(ids.map((id) => id.toLowerCase())),
];

export function toObjectIds(ids: readonly string[]): Types.ObjectId[] {
  return uniqueIds(ids).map((id) => new Types.ObjectId(id));
}

/**
 * Identificador de un parámetro de ruta. Si no tiene el formato correcto, el recurso no
 * puede existir: 404, igual que si no existiera.
 */
export function parseIdParam(value: unknown, code = 'NOT_FOUND'): Types.ObjectId {
  if (typeof value !== 'string' || !objectIdSchema.safeParse(value).success) {
    throw new AppError(404, code, 'Recurso no encontrado');
  }
  return new Types.ObjectId(value);
}
