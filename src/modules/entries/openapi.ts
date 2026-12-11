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
  calendarQuery,
  calendarResponse,
  createEntryBody,
  entryResponse,
  historyQuery,
  historyResponse,
  searchQuery,
  searchResponse,
  updateEntryBody,
} from './schemas.js';

const tags = ['Calendario'];

export function registerEntryPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/calendar',
    tags,
    summary: 'Entradas visibles en un rango de fechas',
    description:
      'Como mucho 92 días (`RANGE_TOO_LARGE`). Sin `courseId`, todos los cursos del usuario y sus notas personales. Un curso ajeno responde 404.',
    security: SESSION_ONLY,
    request: { query: calendarQuery },
    responses: {
      200: json('Entradas por fecha.', calendarResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/calendar/search',
    tags,
    summary: 'Busca entradas por título',
    description:
      'Entre lo que el usuario puede ver en el curso académico actual, sin distinguir mayúsculas ni tildes. Como mucho 50 resultados, por fecha. Sin `courseId`, incluye sus notas personales. Un curso ajeno responde 404.',
    security: SESSION_ONLY,
    request: { query: searchQuery },
    responses: {
      200: json('Resultados por fecha.', searchResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/entries',
    tags,
    summary: 'Crea un examen, una entrega, un evento o una nota',
    description:
      'Exámenes y entregas: profesorado que imparte la asignatura en el curso. Eventos: profesorado del curso. Notas del grupo: delegado o subdelegado. Notas personales: cualquiera, sin curso. Sin permiso: 404. Otros errores: `COURSE_ARCHIVED`, `OUT_OF_ACADEMIC_YEAR`, `INVALID_SUBJECT`, `ENTRY_TOO_LONG` (más de 92 días), `OUT_OF_RANGE` (nota personal lejos del curso actual).',
    security: SESSION_AND_CSRF,
    request: jsonBody(createEntryBody),
    responses: {
      201: json('Entrada creada.', entryResponse),
      ...errorResponses(400, 401, 404, 409),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/entries/{id}',
    tags,
    summary: 'Edita una entrada propia u oculta una nota del grupo',
    description:
      'Solo su autor, mientras conserve el papel con el que la creó. Queda en el historial. Si otra persona la cambió a la vez: `ENTRY_CHANGED`. Con `hidden` (y nada más), el profesorado del curso oculta o vuelve a mostrar una nota del grupo. Al cambiar las fechas: `ENTRY_TOO_LONG` y `OUT_OF_RANGE` como al crearla.',
    security: SESSION_AND_CSRF,
    request: { params: idParams, ...jsonBody(updateEntryBody) },
    responses: {
      200: json('Entrada actualizada.', entryResponse),
      ...errorResponses(400, 401, 404, 409),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/entries/{id}/done',
    tags,
    summary: 'Marca una entrega como hecha (privado)',
    description:
      'Marca personal: solo la ve quien la pone y no aparece en estadísticas ni en el iCal. Solo entregas que la persona puede ver (si no, 404); otros tipos: 400. Repetirla no cambia nada.',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: {
      200: json('Entrega con `done: true`.', entryResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/entries/{id}/done',
    tags,
    summary: 'Quita la marca de «hecha»',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: {
      200: json('Entrega con `done: false`.', entryResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/entries/{id}',
    tags,
    summary: 'Borra una entrada propia',
    description: 'Borrado lógico: el historial se conserva.',
    security: SESSION_AND_CSRF,
    request: { params: idParams },
    responses: { 204: { description: 'Borrada.' }, ...errorResponses(401, 404) },
  });

  registry.registerPath({
    method: 'get',
    path: '/entries/{id}/history',
    tags,
    summary: 'Historial de cambios de una entrada',
    description:
      'Profesorado del curso. Incluye entradas borradas. Las notas personales no tienen historial.',
    security: SESSION_ONLY,
    request: { params: idParams, query: historyQuery },
    responses: {
      200: json('Cambios, del más antiguo al más reciente.', historyResponse),
      ...errorResponses(400, 401, 404),
    },
  });
}
