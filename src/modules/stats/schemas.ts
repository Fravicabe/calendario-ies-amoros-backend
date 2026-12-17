import { academicYearSchema } from '../courses/schemas.js';
import { z } from '../../lib/zod.js';

export const statsQuery = z.object({
  academicYear: academicYearSchema
    .optional()
    .openapi({ description: 'Por defecto, el curso académico de hoy.' }),
});

const count = z.number().int().min(0);
const typeCounts = z.object({ exams: count, assignments: count, events: count });
const courseRef = z.object({ courseId: z.string(), name: z.string() });
const subjectCounts = z.object({
  subjectId: z.string(),
  name: z.string(),
  exams: count,
  assignments: count,
});

export const statsResponse = z
  .object({
    academicYear: z.string(),
    today: z.string().openapi({ description: 'Fecha de hoy en España (`YYYY-MM-DD`).' }),
    limits: z.object({
      maxExamsPerWeek: count,
      maxExamsPerDay: count,
      maxItemsPerDay: count,
    }),
    upcoming: z.object({
      next30Days: typeCounts.openapi({ description: 'De hoy a dentro de 29 días.' }),
      previous30Days: typeCounts.openapi({ description: 'Los 30 días anteriores a hoy.' }),
    }),
    workload: z
      .object({
        weeks: z.array(
          z.object({
            week: z.string(),
            start: z.string(),
            end: z.string(),
            lective: z.boolean().openapi({ description: 'Tiene algún día con clase.' }),
          }),
        ),
        courses: z.array(
          courseRef.extend({
            cells: z.array(z.object({ exams: count, assignments: count, overloaded: z.boolean() })),
          }),
        ),
      })
      .openapi({ description: 'Próximas 6 semanas desde la de hoy, por curso.' }),
    publishedByWeek: z
      .array(z.object({ week: z.string(), start: z.string(), count }))
      .openapi({ description: 'Exámenes, entregas y eventos creados en las últimas 8 semanas.' }),
    leadTime: z.object({
      medianDays: z.number().nullable(),
      courses: z.array(
        courseRef.extend({
          exams: count,
          withSevenDaysNotice: count,
          rescheduled: count.openapi({ description: 'Exámenes a los que se cambió la fecha.' }),
        }),
      ),
    }),
    bySubject: z
      .array(subjectCounts)
      .openapi({ description: 'Las 10 asignaturas con más exámenes en el curso académico.' }),
    subjectsByCourse: z.array(courseRef.extend({ subjects: z.array(subjectCounts) })).openapi({
      description:
        'Exámenes y entregas de cada asignatura dentro de cada curso, de más a menos exámenes. ' +
        'Una asignatura común a varios cursos aparece en cada uno con sus propias cifras.',
    }),
    accounts: z.object({
      teachers: z.object({ active: count, invited: count }),
      students: z.object({ active: count, invited: count }),
    }),
    alerts: z.object({
      overloadedWeeks: z.array(
        courseRef.extend({ week: z.string(), start: z.string(), end: z.string(), exams: count }),
      ),
      nonLectiveEntries: z.array(
        courseRef.extend({ date: z.string(), type: z.enum(['exam', 'assignment']) }),
      ),
      coursesWithoutTutor: z.array(courseRef),
      staleInvitations: count.openapi({
        description: 'Profesorado invitado hace más de 7 días que aún no ha entrado.',
      }),
    }),
  })
  .openapi('Stats');

export type StatsResponse = z.infer<typeof statsResponse>;
