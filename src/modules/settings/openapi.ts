import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  errorResponses,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import { settingsResponse, updateSettingsBody } from './schemas.js';

const tags = ['Ajustes'];

export function registerSettingsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/settings',
    tags,
    summary: 'Límites vigentes y último cambio (administración)',
    security: SESSION_ONLY,
    responses: { 200: json('Límites.', settingsResponse), ...errorResponses(401, 403) },
  });

  registry.registerPath({
    method: 'patch',
    path: '/settings',
    tags,
    summary: 'Cambia uno o varios límites (administración)',
    description:
      'Queda en el historial y se puede deshacer. `INCONSISTENT_LIMITS` si los exámenes por día superan los de la semana o el total por día; `SETTINGS_CHANGED` si otra persona los cambió a la vez.',
    security: SESSION_AND_CSRF,
    request: jsonBody(updateSettingsBody),
    responses: {
      200: json('Límites actualizados.', settingsResponse),
      ...errorResponses(400, 401, 403, 409),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/settings/undo',
    tags,
    summary: 'Deshace el último cambio de límites (administración)',
    description: 'Se puede repetir para ir más atrás. `NOTHING_TO_UNDO` si no queda ninguno.',
    security: SESSION_AND_CSRF,
    responses: {
      200: json('Límites tras deshacer.', settingsResponse),
      ...errorResponses(401, 403, 409),
    },
  });
}
