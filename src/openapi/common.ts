import type { ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { z } from '../lib/zod.js';

export const errorSchema = z
  .object({
    error: z.object({
      code: z.string().openapi({ example: 'VALIDATION_ERROR' }),
      message: z.string(),
      details: z.unknown().optional().openapi({
        description: 'Solo en algunos errores, como `WORKLOAD_LIMIT_EXCEEDED` o `NON_LECTIVE_DAY`.',
      }),
    }),
  })
  .openapi('Error');

const ERROR_DESCRIPTIONS = {
  400: 'Datos no válidos (`VALIDATION_ERROR` u otro código concreto).',
  401: 'Sin sesión o credenciales incorrectas.',
  403: 'Sin permiso (`FORBIDDEN`), o petición de otro origen o sin token CSRF (`CSRF_ORIGIN`, `CSRF_TOKEN`).',
  404: 'No existe o no tienes acceso.',
  409: 'Conflicto con el estado actual.',
  429: 'Demasiados intentos. Incluye la cabecera `Retry-After`.',
} as const;

type ErrorStatus = keyof typeof ERROR_DESCRIPTIONS;

/** Respuestas de error con el formato común `{ error: { code, message } }`. */
export function errorResponses(...statuses: ErrorStatus[]): Record<number, ResponseConfig> {
  return Object.fromEntries(
    statuses.map((status) => [
      status,
      {
        description: ERROR_DESCRIPTIONS[status],
        content: { 'application/json': { schema: errorSchema } },
      },
    ]),
  );
}

/** Cuerpo JSON de una respuesta. */
export function json(description: string, schema: z.ZodType): ResponseConfig {
  return { description, content: { 'application/json': { schema } } };
}

/** Rutas que modifican datos: cookie de sesión + token CSRF. */
export const SESSION_AND_CSRF = [{ session: [], csrf: [] }];
export const SESSION_ONLY = [{ session: [] }];

/** Cuerpo JSON de una petición. */
export const jsonBody = (schema: z.ZodType) => ({
  body: { content: { 'application/json': { schema } } },
});

/** Parámetro `:id` de la ruta. */
export const idParams = z.object({
  id: z
    .string()
    .openapi({ param: { name: 'id', in: 'path' }, example: '665f1c2a9b1e8a0012345678' }),
});
