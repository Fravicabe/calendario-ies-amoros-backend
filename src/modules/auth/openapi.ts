import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, json, SESSION_AND_CSRF, SESSION_ONLY } from '../../openapi/common.js';
import {
  activateBody,
  changePasswordBody,
  csrfResponse,
  loginBody,
  meResponse,
  sessionResponse,
} from './schemas.js';

const jsonBody = <T>(schema: T) => ({ body: { content: { 'application/json': { schema } } } });

export function registerAuthPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: '/auth/login',
    tags: ['Autenticación'],
    summary: 'Inicia sesión',
    description:
      'Responde igual si el correo no existe o la contraseña falla. Límite: 5 fallos por cuenta y 20 por IP cada 15 minutos.',
    request: jsonBody(loginBody),
    responses: {
      200: json('Sesión iniciada.', sessionResponse),
      ...errorResponses(400, 401, 403, 429),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/activate',
    tags: ['Autenticación'],
    summary: 'Activa una cuenta invitada eligiendo contraseña',
    description: 'El token es de un solo uso y caduca a los 7 días (`INVALID_INVITATION`).',
    request: jsonBody(activateBody),
    responses: {
      200: json('Cuenta activada y sesión iniciada.', sessionResponse),
      ...errorResponses(400, 403),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/logout',
    tags: ['Autenticación'],
    summary: 'Cierra la sesión actual',
    security: SESSION_AND_CSRF,
    responses: { 204: { description: 'Sesión cerrada.' }, ...errorResponses(401, 403) },
  });

  registry.registerPath({
    method: 'get',
    path: '/auth/me',
    tags: ['Autenticación'],
    summary: 'Usuario actual, sus cursos y el token CSRF',
    security: SESSION_ONLY,
    responses: { 200: json('Usuario actual.', meResponse), ...errorResponses(401) },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/password',
    tags: ['Autenticación'],
    summary: 'Cambia la contraseña y cierra las demás sesiones',
    security: SESSION_AND_CSRF,
    request: jsonBody(changePasswordBody),
    responses: {
      200: json('Contraseña cambiada; nueva cookie de sesión.', csrfResponse),
      ...errorResponses(400, 401, 403, 429),
    },
  });
}
