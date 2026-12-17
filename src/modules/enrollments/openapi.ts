import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { pageQuery } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import {
  errorResponses,
  idParams,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import {
  admissionResponse,
  admitStudentsBody,
  courseStudent,
  courseStudentPage,
  invitationInfo,
  renameStudentBody,
  resendInvitationBody,
} from './schemas.js';

const tags = ['Alumnado'];

export function registerEnrollmentPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/courses/{id}/students',
    tags,
    summary: 'Alumnado del curso (profesorado y tutor del curso, o administración)',
    security: SESSION_ONLY,
    request: { params: idParams, query: pageQuery },
    responses: {
      200: json('Página de alumnos.', courseStudentPage),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/courses/{id}/students',
    tags,
    summary:
      'Admite alumnos por correo (profesor que imparte en el curso, su tutor o administración)',
    description:
      'Hasta 100 correos. Responde con un resultado por correo: invitado, matriculado, ya matriculado o rechazado (con el motivo). El correo de una cuenta retirada (por ejemplo, una administración provisional ya cedida) se reabre como alumno invitado. Errores generales: `INVALID_SUBJECT`, `COURSE_ARCHIVED`.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(admitStudentsBody) },
    responses: {
      200: json('Informe de la admisión.', admissionResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/courses/{id}/students/{studentId}',
    tags,
    summary:
      'Cambia el nombre de un alumno del curso (profesor que imparte en el curso, su tutor o administración)',
    description:
      'El nombre provisional sale del correo, que suele ser una abreviatura. Es el de la cuenta: se ve en todos sus cursos.',
    security: SESSION_AND_CSRF,
    request: {
      params: idParams.extend({
        studentId: z.string().openapi({ param: { name: 'studentId', in: 'path' } }),
      }),
      ...jsonBody(renameStudentBody),
    },
    responses: {
      200: json('El alumno con su nombre nuevo.', courseStudent),
      ...errorResponses(400, 401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/courses/{id}/students/{studentId}',
    tags,
    summary:
      'Retira a un alumno del curso (profesor que imparte en el curso, su tutor o administración)',
    description: 'Pierde el acceso al instante. Si era delegado o subdelegado, deja de serlo.',
    security: SESSION_AND_CSRF,
    request: {
      params: idParams.extend({
        studentId: z.string().openapi({ param: { name: 'studentId', in: 'path' } }),
      }),
    },
    responses: { 204: { description: 'Retirado.' }, ...errorResponses(401, 403, 404) },
  });

  registry.registerPath({
    method: 'post',
    path: '/invitations/{id}/resend',
    tags,
    summary: 'Reenvía la invitación o devuelve el enlace (profesorado del alumno o administración)',
    description:
      '`id` es el usuario invitado. El enlace anterior deja de valer. Cuenta ya activada: `NOT_INVITED`.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(resendInvitationBody) },
    responses: {
      200: json('Invitación nueva.', invitationInfo),
      ...errorResponses(400, 401, 403, 404, 409, 429),
    },
  });
}
