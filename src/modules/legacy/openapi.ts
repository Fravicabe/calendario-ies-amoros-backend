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
  courseStudentsResponse,
  createItemBody,
  registerCoursesResponse,
  registerItemBody,
  handoverBody,
  legacyLoanResponse,
  legacyMeResponse,
  legacyRequestResponse,
  legacyStudentHistory,
  listLoansQuery,
  legacyRankingResponse,
  legacyStatsResponse,
  legacySummaryResponse,
  summaryQuery,
  requestItemBody,
  returnLoanBody,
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
    method: 'post',
    path: '/legacy/items/register',
    tags,
    summary: 'Registra un objeto entregado en persona (quien gestiona)',
    description:
      'Queda `available` al momento, con su ubicación. `donorId` es un alumno del curso o `null` (sin promoción ni ranking). Errores: `INVALID_SUBJECT`, `INVALID_DONOR`.',
    security: SESSION_AND_CSRF,
    request: jsonBody(registerItemBody),
    responses: {
      201: json('Objeto registrado.', legacyItemResponse),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/register/courses',
    tags,
    summary: 'Cursos y asignaturas en los que puedo registrar objetos',
    description:
      'Administración, jefatura y responsables de Legado: todos los cursos activos. Tutoría: sus cursos.',
    security: SESSION_ONLY,
    responses: {
      200: json('Cursos con sus asignaturas.', registerCoursesResponse),
      ...errorResponses(401, 403),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/register/courses/{id}/students',
    tags,
    summary: 'Alumnado de un curso, para elegir donante',
    security: SESSION_ONLY,
    request: { params: idParams },
    responses: {
      200: json('Alumnado (id y nombre).', courseStudentsResponse),
      ...errorResponses(401, 403),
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

  registry.registerPath({
    method: 'post',
    path: '/legacy/items/{id}/requests',
    tags,
    summary: 'Pide un objeto disponible (alumnado, L3)',
    description:
      'Errores (409): `INVALID_STATUS`, `OWN_ITEM`, `OVERDUE_LOAN`, `LOAN_LIMIT` (solo préstamos), `REQUEST_LIMIT` (3 pendientes), `ALREADY_REQUESTED`.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(requestItemBody) },
    responses: {
      201: json('Petición creada, con su puesto en la cola.', legacyRequestResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/items/{id}/requests',
    tags,
    summary: 'Cola de espera de un objeto (quien lo gestiona)',
    description: 'Primero quien no tiene préstamos activos; dentro de cada grupo, por orden.',
    security: SESSION_ONLY,
    request: { params: idParams },
    responses: {
      200: json(
        'Peticiones pendientes en orden.',
        z.object({ items: z.array(legacyRequestResponse) }),
      ),
      ...errorResponses(401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/legacy/requests/{id}',
    tags,
    summary: 'Cancela una petición pendiente propia',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: { 204: { description: 'Cancelada.' }, ...errorResponses(401, 404) },
  });

  registry.registerPath({
    method: 'post',
    path: '/legacy/items/{id}/handover',
    tags,
    summary: 'Entrega el objeto a una petición (L4)',
    description:
      'Préstamo hasta `dueDate` (por defecto, 30 de junio) o donación definitiva según el tipo. Errores: `REQUEST_NOT_FOUND` (404), `SKIP_REASON_REQUIRED`, `INVALID_DUE_DATE` (400, pasada o a más de un año), `INVALID_STATUS`, `OVERDUE_LOAN`, `LOAN_LIMIT` (409).',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(handoverBody) },
    responses: {
      201: json('Entrega registrada.', legacyLoanResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/legacy/loans/{id}/return',
    tags,
    summary: 'Recoge un préstamo (L4)',
    description: 'En buen estado vuelve al catálogo; deteriorado, se retira.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(returnLoanBody) },
    responses: {
      200: json('Devolución registrada.', legacyLoanResponse),
      ...errorResponses(400, 401, 403, 404, 409),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/loans',
    tags,
    summary: 'Préstamos activos o vencidos de todo el centro',
    security: SESSION_ONLY,
    request: { query: listLoansQuery },
    responses: {
      200: json('Préstamos (máximo 500).', z.object({ items: z.array(legacyLoanResponse) })),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/me',
    tags,
    summary: 'Lo mío en Legado: propuestas, peticiones y préstamos',
    security: SESSION_ONLY,
    responses: { 200: json('Mi situación.', legacyMeResponse), ...errorResponses(401) },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/students/{id}/history',
    tags,
    summary: 'Historial de un alumno en Legado (profesorado, RF-L03)',
    security: SESSION_ONLY,
    request: { params: idParams },
    responses: {
      200: json('Donados, peticiones y préstamos.', legacyStudentHistory),
      ...errorResponses(401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/summary',
    tags,
    summary: 'Objetos disponibles por asignatura de un curso (aviso del calendario, L5)',
    security: SESSION_ONLY,
    request: { query: summaryQuery },
    responses: {
      200: json('Cifras por asignatura.', legacySummaryResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/stats',
    tags,
    summary: 'Cifras de Legado para el centro (RF-L04)',
    security: SESSION_ONLY,
    responses: { 200: json('Cifras.', legacyStatsResponse), ...errorResponses(401, 403) },
  });

  registry.registerPath({
    method: 'get',
    path: '/legacy/ranking',
    tags,
    summary: 'Promociones que más han donado (RF-L06)',
    security: SESSION_ONLY,
    responses: {
      200: json('Las primeras posiciones.', legacyRankingResponse),
      ...errorResponses(401),
    },
  });
}
