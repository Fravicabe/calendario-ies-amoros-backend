import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, json, SESSION_AND_CSRF, SESSION_ONLY } from '../../openapi/common.js';
import {
  activateBody,
  changePasswordBody,
  csrfResponse,
  loginBody,
  meResponse,
  sessionResponse,
  twoFactorDisableBody,
  twoFactorEnableBody,
  twoFactorEnableResponse,
  twoFactorSetupBody,
  twoFactorSetupResponse,
  twoFactorStatusResponse,
} from './schemas.js';

const jsonBody = <T>(schema: T) => ({ body: { content: { 'application/json': { schema } } } });

export function registerAuthPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: '/auth/login',
    tags: ['Autenticación'],
    summary: 'Inicia sesión',
    description:
      'Responde igual si el correo no existe o la contraseña falla. Límite: 5 fallos por cuenta y 60 por IP cada 15 minutos. Si la cuenta tiene verificación en dos pasos y no se envía `code`: 401 `TWO_FACTOR_REQUIRED`; con un código incorrecto o ya usado: 401 `INVALID_CODE` (5 intentos cada 15 minutos).',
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

  const twoFactor = { tags: ['Autenticación'], security: SESSION_AND_CSRF };

  registry.registerPath({
    method: 'get',
    path: '/auth/2fa',
    tags: ['Autenticación'],
    summary: 'Estado de la verificación en dos pasos',
    security: SESSION_ONLY,
    responses: { 200: json('Estado.', twoFactorStatusResponse), ...errorResponses(401) },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/2fa/setup',
    ...twoFactor,
    summary: 'Empieza a activar la verificación en dos pasos (personal)',
    description:
      'Pide la contraseña actual y crea una clave nueva, aún sin activar. El alumnado: 403. Ya activada: 409 `TWO_FACTOR_ENABLED`.',
    request: jsonBody(twoFactorSetupBody),
    responses: {
      200: json('Clave para la aplicación de autenticación.', twoFactorSetupResponse),
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/2fa/enable',
    ...twoFactor,
    summary: 'Confirma un código y activa la verificación en dos pasos',
    description:
      'Devuelve ocho códigos de recuperación que no se vuelven a mostrar. Código incorrecto: 400 `INVALID_CODE`. Sin activación pendiente: 409 `TWO_FACTOR_NOT_PENDING`.',
    request: jsonBody(twoFactorEnableBody),
    responses: {
      200: json('Activada.', twoFactorEnableResponse),
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/auth/2fa/disable',
    ...twoFactor,
    summary: 'Desactiva la verificación en dos pasos',
    description: 'Pide la contraseña actual y un código (de la aplicación o de recuperación).',
    request: jsonBody(twoFactorDisableBody),
    responses: {
      204: { description: 'Desactivada.' },
      ...errorResponses(400, 401, 403, 409, 429),
    },
  });
}
