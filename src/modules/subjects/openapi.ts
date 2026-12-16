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
  createSubjectBody,
  listSubjectsQuery,
  subjectPage,
  subjectResponse,
  updateSubjectBody,
} from './schemas.js';

const tags = ['Organización del centro'];

export function registerSubjectPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/subjects',
    tags,
    summary: 'Lista las asignaturas (administración y profesorado)',
    description:
      'El alumnado solo puede pedir las de un curso suyo (`courseId`), y le llegan sin `teacherIds`; un curso ajeno da 404.',
    security: SESSION_ONLY,
    request: { query: listSubjectsQuery },
    responses: {
      200: json('Página de asignaturas.', subjectPage),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/subjects',
    tags,
    summary: 'Crea una asignatura con sus cursos y profesorado (administración)',
    description:
      'Errores: `INVALID_COURSE`, `INVALID_TEACHER`, `OUT_OF_RANGE` (curso académico que no es el anterior, el actual ni el siguiente).',
    security: SESSION_AND_CSRF,
    request: jsonBody(createSubjectBody),
    responses: {
      201: json('Asignatura creada.', subjectResponse),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/subjects/{id}',
    tags,
    summary: 'Cambia el nombre, los cursos o el profesorado (administración)',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(updateSubjectBody) },
    responses: {
      200: json('Asignatura actualizada.', subjectResponse),
      ...errorResponses(400, 401, 403, 404),
    },
  });
}
