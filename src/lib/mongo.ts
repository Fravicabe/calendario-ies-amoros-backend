import { trusted } from 'mongoose';

/** ¿Es un error de índice único de MongoDB (código 11000)? */
export function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000
  );
}

/**
 * Comparación por igualdad explícita para valores que vienen del cliente (ya validados).
 * `$eq` impide que un objeto como `{ $ne: null }` se interprete como operador, aunque
 * algún día se colara sin validar. `trusted` evita que `sanitizeFilter` lo vuelva a envolver.
 */
export function eq<T>(value: T): { $eq: T } {
  return trusted({ $eq: value });
}
