import { objectIdSchema } from '../../lib/ids.js';
import { pageQuery, pageSchema } from '../../lib/pagination.js';
import { isAcademicYear } from '../../lib/validators.js';
import { z } from '../../lib/zod.js';
import { COURSE_LEVELS } from './model.js';

export const academicYearSchema = z
  .string()
  .refine(isAcademicYear)
  .openapi({ example: '2026-2027', description: 'Dos años consecutivos.' });

const name = z.string().trim().min(1).max(60).openapi({ example: '1º DAW' });
const cycle = z.string().trim().min(1).max(20).openapi({ example: 'DAW' });
const level = z.enum(COURSE_LEVELS);

export const courseResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    cycle: z.string(),
    level,
    academicYear: z.string(),
    tutorId: z.string().nullable(),
    delegateId: z.string().nullable(),
    subdelegateId: z.string().nullable(),
    archived: z.boolean(),
  })
  .openapi('Course');

export const coursePage = pageSchema(courseResponse).openapi('CoursePage');

export const listCoursesQuery = pageQuery.extend({
  academicYear: academicYearSchema.optional(),
  archived: z
    .enum(['true', 'false'])
    .optional()
    .openapi({ description: 'Sin indicar: solo los no archivados.' }),
});

export const createCourseBody = z
  .strictObject({
    name,
    cycle,
    level,
    academicYear: academicYearSchema,
    tutorId: objectIdSchema.nullable().optional(),
  })
  .openapi('CreateCourseRequest');

export const updateCourseBody = z
  .strictObject({
    name: name.optional(),
    cycle: cycle.optional(),
    level: level.optional(),
    tutorId: objectIdSchema
      .nullable()
      .optional()
      .openapi({ description: '`null` quita al tutor.' }),
    archived: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Nada que cambiar' })
  .openapi('UpdateCourseRequest');

export const delegatesBody = z
  .strictObject({
    delegateId: objectIdSchema.nullable(),
    subdelegateId: objectIdSchema.nullable(),
  })
  .refine(
    (b) => b.delegateId === null || b.delegateId.toLowerCase() !== b.subdelegateId?.toLowerCase(),
    { error: 'Delegado y subdelegado deben ser personas distintas' },
  )
  .openapi('SetDelegatesRequest', {
    description: '`null` deja el puesto vacío. Ambos deben estar matriculados en el curso.',
  });

export type CreateCourseInput = z.infer<typeof createCourseBody>;
export type UpdateCourseInput = z.infer<typeof updateCourseBody>;
export type DelegatesInput = z.infer<typeof delegatesBody>;
export type CourseResponse = z.infer<typeof courseResponse>;
