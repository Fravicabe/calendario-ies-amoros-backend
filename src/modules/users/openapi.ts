import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { pageQuery } from '../../lib/pagination.js';
import {
  errorResponses,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import { createTeacherBody, newTeacherResponse, teacherPage } from './schemas.js';

const tags = ['Organización del centro'];

export function registerTeacherPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/teachers',
    tags,
    summary: 'Lista el profesorado (administración)',
    security: SESSION_ONLY,
    request: { query: pageQuery },
    responses: {
      200: json('Página de profesores.', teacherPage),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/teachers',
    tags,
    summary: 'Da de alta un profesor y le envía la invitación (administración)',
    description:
      'Correo `@edu.gva.es`. Si ya existe: `EMAIL_IN_USE`. Límite: 200 invitaciones al día por persona.',
    security: SESSION_AND_CSRF,
    request: jsonBody(createTeacherBody),
    responses: {
      201: json('Profesor invitado.', newTeacherResponse),
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });
}
