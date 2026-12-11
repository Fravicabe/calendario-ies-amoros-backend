import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import {
  errorResponses,
  json,
  jsonBody,
  SESSION_AND_CSRF,
  SESSION_ONLY,
} from '../../openapi/common.js';
import {
  academicYearParams,
  addNonLectiveDayBody,
  dayParams,
  replaceSchoolCalendarBody,
  schoolCalendarQuery,
  schoolCalendarResponse,
} from './schemas.js';

const tags = ['Calendario escolar'];

export function registerSchoolCalendarPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/school-calendar',
    tags,
    summary: 'Inicio y fin de las clases y días no lectivos (cualquier usuario con sesión)',
    description:
      'Si el curso tiene fechas oficiales precargadas y aún no hay calendario, se crea con ellas.',
    security: SESSION_ONLY,
    request: { query: schoolCalendarQuery },
    responses: {
      200: json('Calendario escolar.', schoolCalendarResponse),
      ...errorResponses(400, 401, 404),
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/school-calendar/{academicYear}',
    tags,
    summary: 'Sustituye el calendario escolar (administración)',
    description:
      'Se puede deshacer. Fechas fuera del año académico: `OUT_OF_ACADEMIC_YEAR`. Solo el curso académico anterior, el actual o el siguiente (`OUT_OF_RANGE`).',
    security: SESSION_AND_CSRF,
    request: { params: academicYearParams, ...jsonBody(replaceSchoolCalendarBody) },
    responses: {
      200: json('Calendario guardado.', schoolCalendarResponse),
      ...errorResponses(400, 401, 403),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/school-calendar/{academicYear}/import',
    tags,
    summary: 'Recarga las fechas oficiales sin tocar las manuales (administración)',
    description:
      'Se puede deshacer. Sin datos precargados: `OFFICIAL_CALENDAR_NOT_FOUND`. Solo el curso académico anterior, el actual o el siguiente (`OUT_OF_RANGE`).',
    security: SESSION_AND_CSRF,
    request: { params: academicYearParams },
    responses: {
      200: json('Calendario actualizado.', schoolCalendarResponse),
      ...errorResponses(400, 401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/school-calendar/{academicYear}/days',
    tags,
    summary: 'Añade un día no lectivo suelto (profesorado y administración)',
    description: 'Queda como `manual` y se puede deshacer. Fuera del año: `OUT_OF_ACADEMIC_YEAR`.',
    security: SESSION_AND_CSRF,
    request: { params: academicYearParams, ...jsonBody(addNonLectiveDayBody) },
    responses: {
      201: json('Calendario con el día añadido.', schoolCalendarResponse),
      ...errorResponses(400, 401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/school-calendar/{academicYear}/days/{dayId}',
    tags,
    summary: 'Quita un día no lectivo (profesorado y administración)',
    description:
      'Los días oficiales solo los quita la administración (`OFFICIAL_DAY`). No existe: `DAY_NOT_FOUND`.',
    security: SESSION_AND_CSRF,
    request: { params: dayParams },
    responses: {
      200: json('Calendario sin ese día.', schoolCalendarResponse),
      ...errorResponses(401, 403, 404),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/school-calendar/{academicYear}/undo',
    tags,
    summary: 'Deshace el último cambio del calendario escolar (administración)',
    description:
      'Si el cambio deshecho fue crearlo, responde 204 y ya no hay calendario. `NOTHING_TO_UNDO` si no queda ninguno.',
    security: SESSION_AND_CSRF,
    request: { params: academicYearParams },
    responses: {
      200: json('Calendario tras deshacer.', schoolCalendarResponse),
      204: { description: 'Ya no hay calendario para ese curso.' },
      ...errorResponses(400, 401, 403, 409),
    },
  });
}
