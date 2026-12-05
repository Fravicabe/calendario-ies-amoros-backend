import { isIsoDate } from '../../lib/dates.js';
import { objectIdSchema } from '../../lib/ids.js';
import { z } from '../../lib/zod.js';
import { academicYearSchema } from '../courses/schemas.js';
import { DAY_SOURCES, SCOPES } from './model.js';

export const MAX_NON_LECTIVE_DAYS = 100;

const isoDate = z.string().refine(isIsoDate).openapi({ example: '2026-10-09' });
const text = z.string().trim().min(1).max(100);

const name = z.strictObject({ es: text, ca: text.optional(), en: text.optional() }).openapi({
  description: 'Nombre en castellano, valenciano e inglés. Si falta uno, se usa el castellano.',
});

const nonLectiveDayInput = z
  .strictObject({
    from: isoDate,
    to: isoDate
      .optional()
      .openapi({ description: 'Último día del periodo; sin indicar, un solo día.' }),
    name,
    scope: z.enum(SCOPES),
    source: z.enum(DAY_SOURCES).default('manual'),
    reference: z
      .url({ protocol: /^https$/ })
      .max(500)
      .optional(),
  })
  .refine((d) => d.to === undefined || d.from <= d.to, { error: 'El final va antes del inicio' });

export const nonLectiveDay = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    name: z.object({ es: z.string(), ca: z.string().optional(), en: z.string().optional() }),
    scope: z.enum(SCOPES),
    source: z.enum(DAY_SOURCES),
    reference: z.string().optional(),
  })
  .openapi('NonLectiveDay');

export const schoolCalendarResponse = z
  .object({
    academicYear: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    nonLectiveDays: z.array(nonLectiveDay),
    canUndo: z.boolean(),
  })
  .openapi('SchoolCalendar');

export const schoolCalendarQuery = z.object({
  academicYear: academicYearSchema.optional().openapi({ description: 'Sin indicar: el actual.' }),
});

export const academicYearParams = z.object({
  academicYear: academicYearSchema.openapi({ param: { name: 'academicYear', in: 'path' } }),
});

/** Un día suelto añadido por profesorado o administración: siempre `manual`. */
export const addNonLectiveDayBody = z
  .strictObject({
    from: isoDate,
    to: isoDate.optional(),
    name,
    scope: z.enum(SCOPES),
    reference: z
      .url({ protocol: /^https$/ })
      .max(500)
      .optional(),
  })
  .refine((d) => d.to === undefined || d.from <= d.to, { error: 'El final va antes del inicio' })
  .openapi('AddNonLectiveDayRequest');

export const dayParams = academicYearParams.extend({
  dayId: objectIdSchema.openapi({ param: { name: 'dayId', in: 'path' } }),
});

export type AddNonLectiveDayInput = z.infer<typeof addNonLectiveDayBody>;

export const replaceSchoolCalendarBody = z
  .strictObject({
    startDate: isoDate,
    endDate: isoDate,
    nonLectiveDays: z.array(nonLectiveDayInput).max(MAX_NON_LECTIVE_DAYS),
  })
  .refine((c) => c.startDate <= c.endDate, { error: 'El curso termina antes de empezar' })
  .openapi('ReplaceSchoolCalendarRequest', {
    description: 'Sustituye el calendario entero. Los días deben caer dentro del año académico.',
  });

export type SchoolCalendarResponse = z.infer<typeof schoolCalendarResponse>;
export type ReplaceSchoolCalendarInput = z.infer<typeof replaceSchoolCalendarBody>;
export type NonLectiveDay = z.infer<typeof nonLectiveDay>;
