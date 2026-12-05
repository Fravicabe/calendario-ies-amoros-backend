import { trusted, type Types } from 'mongoose';
import { z } from './zod.js';
import { objectIdSchema } from './ids.js';

/** Máximo de elementos por página, según el contrato. */
export const MAX_PAGE_SIZE = 100;

export const pageQuery = z.object({
  cursor: objectIdSchema
    .optional()
    .openapi({ description: 'Valor de `nextCursor` de la página anterior.' }),
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(50),
});

export interface Page<T> {
  items: T[];
  /** `null` cuando no hay más páginas. */
  nextCursor: string | null;
}

export const pageSchema = <T extends z.ZodType>(item: T) =>
  z.object({ items: z.array(item), nextCursor: z.string().nullable() });

/** Filtro para empezar después del cursor. Se ordena por `_id`, que es estable. */
export function afterCursor(cursor: string | undefined): Record<string, unknown> {
  return cursor ? { _id: trusted({ $gt: cursor }) } : {};
}

/**
 * Convierte `limit + 1` documentos en una página: si sobra uno, hay página siguiente.
 */
export function toPage<D extends { _id: Types.ObjectId }, T>(
  docs: readonly D[],
  limit: number,
  map: (doc: D) => T,
): Page<T> {
  const items = docs.slice(0, limit);
  const last = items.at(-1);
  return {
    items: items.map(map),
    nextCursor: docs.length > limit && last ? last._id.toString() : null,
  };
}
