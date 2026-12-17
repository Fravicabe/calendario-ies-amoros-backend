import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { pageQuery } from '../../lib/pagination.js';
import {
  errorResponses,
  idParams,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import {
  adminPage,
  createAdminBody,
  createTeacherBody,
  newAdminResponse,
  newTeacherResponse,
  teacherPage,
  teacherResponse,
} from './schemas.js';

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
      'Correo `@edu.gva.es`. Si ya hay una cuenta activa o invitada: `EMAIL_IN_USE`; si la cuenta estaba retirada, se reabre como profesor invitado. Límite: 200 invitaciones al día por persona.',
    security: SESSION_AND_CSRF,
    request: jsonBody(createTeacherBody),
    responses: {
      201: json('Profesor invitado.', newTeacherResponse),
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });

  for (const [method, summary] of [
    ['put', 'Da el permiso de jefatura de estudios a un profesor (solo administración)'],
    ['delete', 'Quita el permiso de jefatura de estudios a un profesor (solo administración)'],
  ] as const) {
    registry.registerPath({
      method,
      path: '/teachers/{id}/head-of-studies',
      tags,
      summary,
      description:
        'Puede haber varios profesores con jefatura. Un profesor desactivado o inexistente: 404. La jefatura no puede usar esta ruta (403).',
      security: SESSION_AND_CSRF,
      request: { params: idParams },
      responses: {
        200: json('Profesor actualizado.', teacherResponse),
        ...errorResponses(401, 403, 404),
      },
    });
  }

  for (const [method, summary] of [
    ['put', 'Nombra responsable de Legado a un profesor (administración o jefatura)'],
    ['delete', 'Quita a un profesor como responsable de Legado (administración o jefatura)'],
  ] as const) {
    registry.registerPath({
      method,
      path: '/teachers/{id}/legacy-manager',
      tags,
      summary,
      description:
        'Puede haber varios. Gestionan todos los objetos de Legado. Un profesor desactivado o inexistente: 404.',
      security: SESSION_AND_CSRF,
      request: { params: idParams },
      responses: {
        200: json('Profesor actualizado.', teacherResponse),
        ...errorResponses(401, 403, 404),
      },
    });
  }

  registry.registerPath({
    method: 'get',
    path: '/admins',
    tags,
    summary: 'Lista las cuentas de administración activas o invitadas (administración)',
    security: SESSION_ONLY,
    request: { query: pageQuery },
    responses: {
      200: json('Página de cuentas de administración.', adminPage),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admins',
    tags,
    summary: 'Invita a otra persona como administración (administración)',
    description:
      'Correo `@edu.gva.es` (solo la primera cuenta, creada en la primera configuración, puede ser de alumnado). Si ya hay una cuenta activa o invitada: `EMAIL_IN_USE`; si la cuenta estaba retirada, se reabre como administración invitada.',
    security: SESSION_AND_CSRF,
    request: jsonBody(createAdminBody),
    responses: {
      201: json('Cuenta de administración invitada.', newAdminResponse),
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/admins/{id}',
    tags,
    summary: 'Retira una cuenta de administración, también la propia (administración)',
    description:
      'Una invitación sin aceptar se borra; una cuenta activa se desactiva y se cierran sus sesiones. Nunca la última cuenta activa: `LAST_ADMIN`.',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: {
      204: { description: 'Cuenta retirada.' },
      ...errorResponses(401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/users/{id}/2fa',
    tags,
    summary: 'Quita la verificación en dos pasos de una cuenta del personal (administración)',
    description:
      'Para quien ha perdido el móvil y sus códigos de recuperación: tendrá que volver a activarla. Cuentas de alumnado o inexistentes: 404.',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: {
      204: { description: 'Verificación en dos pasos quitada.' },
      ...errorResponses(401, 403, 404),
    },
  });
}
