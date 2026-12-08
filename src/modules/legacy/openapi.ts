import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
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
  approveItemBody,
  createItemBody,
  legacyItemPage,
  legacyItemResponse,
  listItemsQuery,
  photoParams,
  reasonBody,
  updateItemBody,
} from './schemas.js';

const tags = ['Legado'];
const binary = z.string().openapi({ format: 'binary' });
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
const imageContent = Object.fromEntries(IMAGE_TYPES.map((type) => [type, { schema: binary }]));

export function registerLegacyPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/legacy/items',
    tags,
    summary: 'Catálogo de Legado',
    description:
      'El alumnado solo ve los objetos disponibles y los que ha propuesto, sin nombres de otros alumnos (RF-L02).',
    security: SESSION_ONLY,
    request: { query: listItemsQuery },
    responses: {
      200: json('Página de objetos.', legacyItemPage),
      ...errorResponses(400, 401),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/legacy/items',
    tags,
    summary: 'Propone un objeto (alumnado, L1)',
    description:
      'Queda `proposed` hasta que lo apruebe quien gestiona. Errores: `INVALID_COURSE`, `INVALID_SUBJECT`, `PROPOSAL_LIMIT` (5 pendientes).',
    security: SESSION_AND_CSRF,
    request: jsonBody(createItemBody),
    responses: {
      201: json('Objeto propuesto.', legacyItemResponse),
      ...errorResponses(400, 401, 403, 409),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/items/{id}',
    tags,
    summary: 'Detalle de un objeto',
    description: 'Un objeto no aprobado solo lo ven su donante y el personal.',
    security: SESSION_ONLY,
    request: { params: idParams },
    responses: {
      200: json('El objeto.', legacyItemResponse),
      ...errorResponses(401, 404),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/legacy/items/{id}',
    tags,
    summary: 'Corrige los datos de un objeto',
    description: 'Quien gestiona, o el donante mientras está pendiente (sin ubicación ni valor).',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(updateItemBody) },
    responses: {
      200: json('Objeto actualizado.', legacyItemResponse),
      ...errorResponses(400, 401, 403, 404),
    },
  });

  const transitions = [
    ['approve', 'Confirma que lo tiene en mano y lo aprueba (L2)', approveItemBody],
    ['reject', 'Rechaza una propuesta con un motivo (L2)', reasonBody],
    ['withdraw', 'El donante anula su propuesta pendiente', undefined],
    ['retire', 'Retira del catálogo un objeto disponible, con un motivo', reasonBody],
  ] as const;
  for (const [action, summary, body] of transitions) {
    registry.registerPath({
      method: 'post',
      path: `/legacy/items/{id}/${action}`,
      tags,
      summary,
      description: 'Si el objeto ya no está en el estado necesario: `INVALID_STATUS` (409).',
      security: SESSION_AND_CSRF,
      request: body ? { params: idParams, ...jsonBody(body) } : { params: idParams },
      responses: {
        200: json('Objeto actualizado.', legacyItemResponse),
        ...errorResponses(400, 401, 403, 404, 409),
      },
    });
  }

  registry.registerPath({
    method: 'put',
    path: '/legacy/items/{id}/photos',
    tags,
    summary: 'Sube una foto (JPEG, PNG o WebP de hasta 1 MB)',
    description:
      'El cuerpo es la imagen tal cual. Se comprueba el formato por su contenido y se borran sus metadatos (GPS, dispositivo). Máximo 3 por objeto. Errores: `INVALID_IMAGE`, `PHOTO_LIMIT`, `PAYLOAD_TOO_LARGE` (413).',
    security: SESSION_AND_CSRF,
    request: { params: idParams, body: { content: imageContent } },
    responses: {
      201: json('Objeto con la foto nueva.', legacyItemResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/legacy/items/{id}/photos/{photoId}',
    tags,
    summary: 'Quita una foto',
    security: SESSION_AND_CSRF,
    request: { params: photoParams },
    responses: {
      200: json('Objeto sin esa foto.', legacyItemResponse),
      ...errorResponses(401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/photos/{id}',
    tags,
    summary: 'Una foto de un objeto',
    description: 'La ve quien puede ver el objeto.',
    security: SESSION_ONLY,
    request: { params: idParams },
    responses: {
      200: { description: 'La imagen.', content: imageContent },
      ...errorResponses(401, 404),
    },
  });
}
