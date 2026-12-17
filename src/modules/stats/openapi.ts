import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, json, SESSION_ONLY } from '../../openapi/common.js';
import { statsQuery, statsResponse } from './schemas.js';

export function registerStatsPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/stats',
    tags: ['Estadísticas'],
    summary: 'Estadísticas del centro para jefatura',
    description:
      'Solo administración (otros: 403). Cifras agregadas por curso y asignatura: nunca nombres de alumnos ni datos por profesor. Los exámenes en días no lectivos no suman a la carga; las entregas sí.',
    security: SESSION_ONLY,
    request: { query: statsQuery },
    responses: {
      200: json('Estadísticas del curso académico.', statsResponse),
      ...errorResponses(400, 401, 403),
    },
  });
}
