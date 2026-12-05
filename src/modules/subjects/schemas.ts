import { objectIdSchema } from '../../lib/ids.js';
import { pageQuery, pageSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import { academicYearSchema } from '../courses/schemas.js';

/** Límites holgados: IPE puede estar en todos los cursos del centro. */
export const MAX_SUBJECT_COURSES = 60;
export const MAX_SUBJECT_TEACHERS = 30;

const name = z.string().trim().min(1).max(100).openapi({ example: 'Bases de Datos' });
const courseIds = z.array(objectIdSchema).max(MAX_SUBJECT_COURSES);
const teacherIds = z.array(objectIdSchema).max(MAX_SUBJECT_TEACHERS);

export const subjectResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    academicYear: z.string(),
    courseIds: z.array(z.string()),
    teacherIds: z.array(z.string()),
  })
  .openapi('Subject');

export const subjectPage = pageSchema(subjectResponse).openapi('SubjectPage');

export const listSubjectsQuery = pageQuery.extend({
  academicYear: academicYearSchema.optional(),
  courseId: objectIdSchema.optional(),
  teacherId: objectIdSchema.optional(),
});

export const createSubjectBody = z
  .strictObject({
    name,
    academicYear: academicYearSchema,
    courseIds: courseIds.default([]),
    teacherIds: teacherIds.default([]),
  })
  .openapi('CreateSubjectRequest', {
    description: 'Los cursos deben ser del mismo año académico y no estar archivados.',
  });

export const updateSubjectBody = z
  .strictObject({
    name: name.optional(),
    courseIds: courseIds.optional(),
    teacherIds: teacherIds.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Nada que cambiar' })
  .openapi('UpdateSubjectRequest', {
    description: 'Las listas sustituyen a las anteriores.',
  });

export type SubjectResponse = z.infer<typeof subjectResponse>;
export type CreateSubjectInput = z.infer<typeof createSubjectBody>;
export type UpdateSubjectInput = z.infer<typeof updateSubjectBody>;
