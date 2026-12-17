import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { errorResponses, idParams, json, SESSION_ONLY } from '../../openapi/common.js';
import { workloadQuery, workloadResponse } from './schemas.js';

export function registerWorkloadPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/courses/{id}/workload',
    tags: ['Carga'],
    summary: 'Exámenes y entregas de un curso por semana y por día',
    description:
      'Profesorado del curso, su tutor, la jefatura y el alumnado del curso (otros: 404). El alumnado ve solo las asignaturas de su matrícula (todas si no tiene ninguna concreta) y solo las notas del grupo visibles para el curso. Como mucho 92 días (`RANGE_TOO_LARGE`). Los exámenes en días no lectivos o fines de semana no suman a la semana; las entregas sí (vencen igual). Un día está cargado si llega al máximo de exámenes o de elementos por día.',
    security: SESSION_ONLY,
    request: { params: idParams, query: workloadQuery },
    responses: {
      200: json('Carga del curso.', workloadResponse),
      ...errorResponses(400, 401, 404),
    },
  });
}
