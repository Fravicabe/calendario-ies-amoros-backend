import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, json, jsonBody } from '../../openapi/common.js';
import { createFirstAdminBody, firstAdminResponse, setupStatusResponse } from './schemas.js';

const tags = ['Primera configuración'];

export function registerSetupPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/setup',
    tags,
    summary: 'Si se puede crear la primera cuenta de administración',
    responses: { 200: json('Estado.', setupStatusResponse) },
  });

  registry.registerPath({
    method: 'post',
    path: '/setup/admin',
    tags,
    summary: 'Crea la primera cuenta de administración (con SETUP_SECRET)',
    description:
      'Solo mientras no haya ninguna cuenta de administración activa (`SETUP_DONE`). No envía correo: devuelve el enlace para elegir la contraseña. Si la cuenta ya existe pero no se activó, da un enlace nuevo y anula el anterior. `INVALID_SETUP_SECRET` si la clave no coincide; `SETUP_DISABLED` si no hay `SETUP_SECRET`. Máximo 10 intentos por IP cada hora.',
    request: jsonBody(createFirstAdminBody),
    responses: {
      201: json('Cuenta creada o enlace renovado.', firstAdminResponse),
      ...errorResponses(400, 401, 404, 409, 429),
    },
  });
}
