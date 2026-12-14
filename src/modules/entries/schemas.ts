import { isIsoDate } from '../../lib/dates.js';
import { isSafeLink } from '../../lib/validators.js';
import { objectIdSchema } from '../../lib/ids.js';
import { pageQuery, pageSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import {
  ENTRY_TYPES,
  HISTORY_ACTIONS,
  RETYPABLE_TYPES,
  TIME_PATTERN,
  TRACKED_FIELDS,
  VISIBILITIES,
} from './model.js';

/** Rango máximo que se puede pedir de una vez (un trimestre largo). */
export const MAX_RANGE_DAYS = 92;

/**
 * Días como mucho que dura una entrada (un trimestre). Unas prácticas o un viaje caben;
 * una nota que dure 2000 años, no.
 */
export const MAX_ENTRY_DAYS = 92;

const isoDate = z.string().refine(isIsoDate).openapi({ example: '2026-11-17' });
const title = z.string().trim().min(1).max(120);
const description = z.string().trim().max(2000);
const time = z.string().regex(TIME_PATTERN).openapi({ example: '09:30' });
const link = z
  .string()
  .trim()
  .refine(isSafeLink, { error: 'Solo enlaces https:// (como mucho 500 caracteres)' })
  .openapi({
    description: 'Enlace a Aules, Moodle o un documento. Solo `https://`.',
    example: 'https://aules.edu.gva.es/fp/mod/assign/view.php?id=123',
  });

/** Para guardar igualmente tras un aviso 409 (sobrecarga o día no lectivo). */
const confirmations = {
  confirmOverload: z.boolean().optional().openapi({
    description: 'Guardar aunque supere los límites de carga (`WORKLOAD_LIMIT_EXCEEDED`).',
  }),
  confirmNonLective: z.boolean().optional().openapi({
    description: 'Guardar aunque caiga en un día sin clase (`NON_LECTIVE_DAY`).',
  }),
};

export const createEntryBody = z
  .strictObject({
    type: z.enum(ENTRY_TYPES),
    title,
    description: description.optional(),
    date: isoDate,
    endDate: isoDate.optional().openapi({ description: 'Último día; sin indicar, un solo día.' }),
    time: time.optional(),
    link: link.optional(),
    courseId: objectIdSchema
      .optional()
      .openapi({ description: 'Obligatorio salvo en notas personales.' }),
    subjectId: objectIdSchema
      .optional()
      .openapi({ description: 'Obligatorio en exámenes y entregas; opcional en el resto.' }),
    ...confirmations,
    visibility: z.enum(VISIBILITIES).optional().openapi({
      description:
        'Por defecto `private` en notas personales y `course` en el resto. Solo las notas del grupo pueden ser `teachers`.',
    }),
  })
  .refine((e) => e.endDate === undefined || e.date <= e.endDate, {
    error: 'El final va antes del inicio',
  })
  .openapi('CreateEntryRequest');

export const updateEntryBody = z
  .strictObject({
    type: z.enum(RETYPABLE_TYPES).optional().openapi({
      description:
        'Corregir el tipo entre examen, entrega y evento. Un examen o una entrega necesitan asignatura; pasar a evento exige poder crear eventos en el curso.',
    }),
    title: title.optional(),
    description: description.nullable().optional().openapi({ description: '`null` la quita.' }),
    date: isoDate.optional(),
    endDate: isoDate.nullable().optional().openapi({ description: '`null`: un solo día.' }),
    time: time.nullable().optional().openapi({ description: '`null` la quita.' }),
    link: link.nullable().optional().openapi({ description: '`null` lo quita.' }),
    visibility: z.enum(VISIBILITIES).optional(),
    hidden: z.boolean().optional().openapi({
      description:
        'Ocultar (`true`) o volver a mostrar una nota del grupo. Solo el profesorado del curso, y sin otros campos.',
    }),
    ...confirmations,
  })
  .refine(
    ({ confirmOverload: _o, confirmNonLective: _n, ...e }) =>
      Object.values(e).some((v) => v !== undefined),
    { error: 'No hay nada que cambiar' },
  )
  .refine(
    ({ hidden, confirmOverload: _o, confirmNonLective: _n, ...e }) =>
      hidden === undefined || Object.values(e).every((v) => v === undefined),
    { error: 'Ocultar una nota no se combina con otros cambios' },
  )
  .openapi('UpdateEntryRequest', {
    description:
      'El curso y la asignatura no cambian: para eso se borra y se crea otra. El tipo solo cambia entre examen, entrega y evento. `hidden` va solo.',
  });

export const calendarQuery = z
  .object({
    from: isoDate,
    to: isoDate,
    courseId: objectIdSchema.optional(),
    subjectId: objectIdSchema.optional(),
    type: z.enum(ENTRY_TYPES).optional(),
  })
  .refine((q) => q.from <= q.to, { error: 'El final va antes del inicio' });

/** Resultados como mucho de una búsqueda: bastan para encontrar algo concreto. */
export const MAX_SEARCH_RESULTS = 50;

export const searchQuery = z.object({
  q: z.string().trim().min(2).max(60).openapi({ example: 'tema 3' }),
  courseId: objectIdSchema.optional(),
});

export const entryResponse = z
  .object({
    id: z.string(),
    type: z.enum(ENTRY_TYPES),
    title: z.string(),
    description: z.string().optional(),
    date: z.string(),
    endDate: z.string(),
    time: z.string().optional(),
    link: z.string().optional(),
    courseId: z.string().optional(),
    subjectId: z.string().optional(),
    authorId: z.string(),
    visibility: z.enum(VISIBILITIES),
    hidden: z.boolean(),
    canEdit: z.boolean().openapi({ description: 'Si quien pregunta puede editarla y borrarla.' }),
    canHide: z
      .boolean()
      .openapi({ description: 'Si quien pregunta puede ocultarla o mostrarla (notas del grupo).' }),
    done: z.boolean().openapi({
      description:
        'Si quien pregunta marcó la entrega como hecha. Es privado: nadie más lo ve. Siempre `false` en el resto de tipos.',
    }),
  })
  .openapi('Entry');

const subjectSummary = z.object({
  id: z.string(),
  name: z.string(),
  color: z.number().int().min(0).max(11).openapi({
    description:
      'Color estable de la asignatura (0-11) para distinguirla en el calendario: no se repite entre las 12 primeras asignaturas de su curso.',
  }),
});

export const calendarResponse = z
  .object({
    from: z.string(),
    to: z.string(),
    items: z.array(entryResponse),
    subjects: z.array(subjectSummary).openapi({
      description:
        'Nombres de las asignaturas de `items`: el alumnado no puede pedir la lista de asignaturas.',
    }),
  })
  .openapi('Calendar');

export const searchResponse = z
  .object({
    items: z.array(entryResponse),
    subjects: z.array(subjectSummary),
  })
  .openapi('EntrySearch');

export const historyQuery = pageQuery;

export const historyItem = z
  .object({
    id: z.string(),
    action: z.enum(HISTORY_ACTIONS),
    actor: z.object({ id: z.string(), name: z.string() }),
    changes: z.array(
      z.object({
        field: z.enum(TRACKED_FIELDS),
        from: z.string().nullable(),
        to: z.string().nullable(),
      }),
    ),
    at: z.string(),
  })
  .openapi('EntryChange');

export const historyResponse = pageSchema(historyItem).openapi('EntryHistoryPage');

export type CreateEntryInput = z.infer<typeof createEntryBody>;
export type UpdateEntryInput = z.infer<typeof updateEntryBody>;
export type CalendarQuery = z.infer<typeof calendarQuery>;
export type SearchQuery = z.infer<typeof searchQuery>;
export type EntryResponse = z.infer<typeof entryResponse>;
