import { objectIdSchema } from '../../lib/ids.js';
import { pageQuery, pageSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import {
  LEGACY_ACTIONS,
  LEGACY_CONDITIONS,
  LEGACY_KINDS,
  LEGACY_STATUSES,
  MAX_PHOTOS,
} from './model.js';

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const kind = z.enum(LEGACY_KINDS).openapi({
  description: '`loan`: préstamo hasta final de curso. `gift`: donación definitiva.',
});
const condition = z.enum(LEGACY_CONDITIONS).openapi({
  description: 'Estado de conservación: nuevo, bueno, usado o desgastado.',
});
const location = z.string().trim().min(1).max(100).openapi({ example: 'Biblioteca' });
const estimatedValueCents = z
  .number()
  .int()
  .min(0)
  .max(100_000_00)
  .openapi({ description: 'Valor aproximado en céntimos, para el ahorro estimado (RF-L04).' });
const reason = z.string().trim().min(1).max(300);

export const createItemBody = z
  .object({
    name,
    description: description.default(''),
    kind,
    condition,
    subjectId: objectIdSchema,
    courseId: objectIdSchema.openapi({
      description: 'Curso del donante: da la promoción («2º DAW, promoción 2025-2026»).',
    }),
    noPeopleDeclared: z.literal(true).openapi({
      description: 'El alumno declara que en las fotos no salen personas.',
    }),
  })
  .strict()
  .openapi('CreateLegacyItemRequest');

export const updateItemBody = z
  .object({
    name,
    description,
    kind,
    condition,
    location,
    estimatedValueCents: estimatedValueCents.nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nada que cambiar' })
  .openapi('UpdateLegacyItemRequest', {
    description: '`location` y `estimatedValueCents` solo los cambia quien gestiona.',
  });

export const approveItemBody = z
  .object({ location, estimatedValueCents: estimatedValueCents.optional() })
  .strict()
  .openapi('ApproveLegacyItemRequest');

export const reasonBody = z.object({ reason }).strict().openapi('LegacyReasonRequest');

export const listItemsQuery = pageQuery
  .extend({
    status: z.enum(LEGACY_STATUSES).optional().openapi({
      description: 'El alumnado solo puede pedir `available` (o cualquiera con `mine=true`).',
    }),
    courseId: objectIdSchema.optional().openapi({
      description: 'Objetos de las asignaturas que se imparten en ese curso este año.',
    }),
    subject: z.string().trim().min(1).max(100).optional().openapi({
      description: 'Nombre de la asignatura (sin distinguir mayúsculas ni tildes).',
    }),
    q: z.string().trim().min(1).max(100).optional().openapi({ description: 'Busca en el nombre.' }),
    mine: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true')
      .openapi({ description: 'Solo los que he propuesto yo.' }),
  })
  .strict();

const person = z.object({ id: z.string(), name: z.string() });

export const legacyItemResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    kind,
    condition,
    subjectName: z.string(),
    relatedCourses: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({ description: 'Cursos de este año con una asignatura del mismo nombre.' }),
    promotion: z.object({ courseName: z.string(), academicYear: z.string() }),
    status: z.enum(LEGACY_STATUSES),
    location: z.string().nullable(),
    photoIds: z.array(z.string()).max(MAX_PHOTOS),
    mine: z.boolean().openapi({ description: 'Lo propuse yo.' }),
    canManage: z.boolean().openapi({ description: 'Puedo aprobarlo, entregarlo, recogerlo...' }),
    createdAt: z.string(),
    // Solo para el profesorado y la administración (RF-L02).
    donor: person.optional(),
    estimatedValueCents: z.number().int().nullable().optional(),
    history: z
      .array(
        z.object({
          at: z.string(),
          action: z.enum(LEGACY_ACTIONS),
          by: person,
          note: z.string().nullable(),
        }),
      )
      .optional(),
  })
  .openapi('LegacyItem', {
    description:
      'El alumnado nunca recibe `donor`, `estimatedValueCents` ni `history`: solo la promoción donante.',
  });

export const legacyItemPage = pageSchema(legacyItemResponse).openapi('LegacyItemPage');

export const photoParams = z.object({
  id: objectIdSchema.openapi({ param: { name: 'id', in: 'path' } }),
  photoId: objectIdSchema.openapi({ param: { name: 'photoId', in: 'path' } }),
});

export type CreateItemBody = z.infer<typeof createItemBody>;
export type UpdateItemBody = z.infer<typeof updateItemBody>;
export type ApproveItemBody = z.infer<typeof approveItemBody>;
export type ListItemsQuery = z.infer<typeof listItemsQuery>;
export type LegacyItemResponse = z.infer<typeof legacyItemResponse>;
