import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, json, SESSION_AND_CSRF, SESSION_ONLY } from '../../openapi/common.js';
import { icalLinkResponse, icalStatusResponse, icalTokenParams } from './schemas.js';

export function registerIcalPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/ical/token',
    tags: ['iCal'],
    summary: 'Si tengo un enlace iCal activo',
    security: SESSION_ONLY,
    responses: { 200: json('Estado del enlace.', icalStatusResponse), ...errorResponses(401) },
  });
  registry.registerPath({
    method: 'post',
    path: '/ical/token',
    tags: ['iCal'],
    summary: 'Crea o regenera mi enlace iCal',
    description:
      'El enlace anterior deja de funcionar. Solo se guarda un hash del token, así que la URL se muestra una única vez.',
    security: SESSION_AND_CSRF,
    responses: { 201: json('Enlace nuevo.', icalLinkResponse), ...errorResponses(401, 403) },
  });
  registry.registerPath({
    method: 'delete',
    path: '/ical/token',
    tags: ['iCal'],
    summary: 'Revoca mi enlace iCal',
    security: SESSION_AND_CSRF,
    responses: { 204: { description: 'Enlace revocado.' }, ...errorResponses(401, 403) },
  });
  registry.registerPath({
    method: 'get',
    path: '/ical/{token}.ics',
    tags: ['iCal'],
    summary: 'Calendario en formato iCalendar (RFC 5545)',
    description:
      'Sin sesión: quien tenga el enlace. Incluye exámenes, entregas, eventos y notas del grupo visibles para todo el curso, de 60 días atrás a 365 días adelante. Nunca incluye notas personales, notas "solo profesorado" ni notas ocultas. Enlace no válido o revocado: 404.',
    security: [],
    request: { params: icalTokenParams },
    responses: {
      200: {
        description: 'Calendario.',
        content: { 'text/calendar': { schema: { type: 'string' } } },
      },
      ...errorResponses(404),
    },
  });
}
