import { z } from '../../lib/zod.js';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  errorResponses,
  idParams,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import {
  coursePage,
  courseResponse,
  createCourseBody,
  delegatesBody,
  listCoursesQuery,
  updateCourseBody,
} from './schemas.js';

const tags = ['Organización del centro'];

export function registerCoursePaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/courses',
    tags,
    summary: 'Lista los cursos (administración y profesorado)',
    security: SESSION_ONLY,
    request: { query: listCoursesQuery },
    responses: { 200: json('Página de cursos.', coursePage), ...errorResponses(400, 401, 403) },
  });

  registry.registerPath({
    method: 'post',
    path: '/courses',
    tags,
    summary: 'Crea un curso (administración)',
    description:
      'El tutor debe ser un profesor (`INVALID_TEACHER`). Nombre y año únicos (`COURSE_EXISTS`). Solo el curso académico anterior, el actual o el siguiente (`OUT_OF_RANGE`).',
    security: SESSION_AND_CSRF,
    request: jsonBody(createCourseBody),
    responses: {
      201: json('Curso creado.', courseResponse),
      ...errorResponses(400, 401, 403, 409),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/courses/{id}',
    tags,
    summary: 'Cambia nombre, tutor o archiva un curso (administración)',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(updateCourseBody) },
    responses: {
      200: json('Curso actualizado.', courseResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/courses/{id}/delegates',
    tags,
    summary: 'Nombra o quita delegado y subdelegado (tutor del curso)',
    description:
      'Quien no es tutor del curso recibe 404. Deben estar matriculados (`NOT_ENROLLED`); curso archivado: `COURSE_ARCHIVED`.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(delegatesBody) },
    responses: {
      200: json('Curso actualizado.', courseResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  const delegateSubjectParams = z.object({
    id: z.string().openapi({ param: { name: 'id', in: 'path' } }),
    subjectId: z.string().openapi({ param: { name: 'subjectId', in: 'path' } }),
  });
  const delegateSubjectsResponse = z
    .object({ subjectIds: z.array(z.string()) })
    .openapi('DelegateSubjects');
  for (const [method, summary] of [
    ['put', 'Deja al delegado publicar exámenes y entregas de una asignatura'],
    ['delete', 'Quita al delegado el permiso de publicar en una asignatura'],
  ] as const) {
    registry.registerPath({
      method,
      path: '/courses/{id}/delegate-subjects/{subjectId}',
      tags,
      summary,
      description:
        'Quien imparte la asignatura en el curso, o la jefatura de estudios; a cualquier otro, 404. Vale para delegado y subdelegado. Asignatura de otro curso: `INVALID_SUBJECT`; curso archivado: `COURSE_ARCHIVED`. Devuelve las asignaturas con permiso.',
      security: SESSION_AND_CSRF,
      request: { params: delegateSubjectParams },
      responses: {
        200: json('Asignaturas con permiso.', delegateSubjectsResponse),
        ...errorResponses(400, 401, 404, 409),
      },
    });
  }
}
