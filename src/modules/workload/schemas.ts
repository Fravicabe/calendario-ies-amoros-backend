import { isIsoDate } from '../../lib/dates.js';
import { z } from '../../lib/zod.js';

const isoDate = z.string().refine(isIsoDate).openapi({ example: '2026-11-02' });

export const workloadQuery = z
  .object({ from: isoDate, to: isoDate })
  .refine((q) => q.from <= q.to, { error: 'El final va antes del inicio' });

const limitName = z.enum(['maxExamsPerWeek', 'maxExamsPerDay', 'maxItemsPerDay']);

export const nonLectiveWarningSchema = z
  .object({
    date: z.string(),
    reason: z.enum(['weekend', 'holiday', 'no_classes']),
    name: z.string().optional(),
  })
  .openapi('NonLectiveWarning');

export const overloadSchema = z
  .object({
    limit: limitName,
    max: z.number().int(),
    count: z.number().int(),
    period: z.string().openapi({ description: 'Semana ISO (`2026-W46`) o fecha.' }),
  })
  .openapi('Overload');

export const workloadResponse = z
  .object({
    courseId: z.string(),
    from: z.string(),
    to: z.string(),
    limits: z.object({
      maxExamsPerWeek: z.number().int(),
      maxExamsPerDay: z.number().int(),
      maxItemsPerDay: z.number().int(),
    }),
    weeks: z.array(
      z.object({
        week: z.string(),
        start: z.string(),
        end: z.string(),
        exams: z.number().int(),
        assignments: z.number().int(),
        overloaded: z.boolean(),
      }),
    ),
    days: z.array(
      z.object({
        date: z.string(),
        lective: z.boolean(),
        nonLective: nonLectiveWarningSchema.optional(),
        exams: z.number().int(),
        assignments: z.number().int(),
        groupNotes: z.number().int(),
        loaded: z.boolean().openapi({ description: '"Día cargado".' }),
      }),
    ),
  })
  .openapi('Workload');
