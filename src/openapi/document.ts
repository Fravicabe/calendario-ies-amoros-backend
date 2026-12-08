import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { z } from '../lib/zod.js';
import { registerAuthPaths } from '../modules/auth/openapi.js';
import { registerCoursePaths } from '../modules/courses/openapi.js';
import { registerCronPaths } from '../modules/cron/openapi.js';
import { registerEnrollmentPaths } from '../modules/enrollments/openapi.js';
import { registerEntryPaths } from '../modules/entries/openapi.js';
import { registerIcalPaths } from '../modules/ical/openapi.js';
import { registerLegacyPaths } from '../modules/legacy/openapi.js';
import { registerWorkloadPaths } from '../modules/workload/openapi.js';
import { registerSchoolCalendarPaths } from '../modules/school-calendar/openapi.js';
import { registerSettingsPaths } from '../modules/settings/openapi.js';
import { registerSetupPaths } from '../modules/setup/openapi.js';
import { registerStatsPaths } from '../modules/stats/openapi.js';
import { registerSubjectPaths } from '../modules/subjects/openapi.js';
import { registerTeacherPaths } from '../modules/users/openapi.js';
import { json } from './common.js';

/**
 * Contrato OpenAPI 3.1 generado desde los mismos esquemas Zod que validan las peticiones,
 * así que no puede quedarse desactualizado. Es la fuente de verdad para el frontend.
 */
export function buildOpenApiDocument(version: string) {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'session', {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-sid',
    description: 'Cookie de sesión HttpOnly que fija el login.',
  });
  registry.registerComponent('securitySchemes', 'csrf', {
    type: 'apiKey',
    in: 'header',
    name: 'X-CSRF-Token',
    description: 'Token CSRF de la sesión, obligatorio en POST, PUT, PATCH y DELETE.',
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    tags: ['Sistema'],
    summary: 'Estado del servicio',
    responses: {
      200: json(
        'El servicio responde.',
        z.object({ status: z.literal('ok'), service: z.string() }).openapi('Health'),
      ),
    },
  });
  registerAuthPaths(registry);
  registerSetupPaths(registry);
  registerCoursePaths(registry);
  registerSubjectPaths(registry);
  registerTeacherPaths(registry);
  registerSettingsPaths(registry);
  registerEnrollmentPaths(registry);
  registerSchoolCalendarPaths(registry);
  registerEntryPaths(registry);
  registerWorkloadPaths(registry);
  registerStatsPaths(registry);
  registerIcalPaths(registry);
  registerLegacyPaths(registry);
  registerCronPaths(registry);

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: {
      title: 'API del calendario del IES Hermanos Amorós',
      version,
      description:
        'Errores con la forma `{ "error": { "code", "message" } }`. Las peticiones que modifican datos exigen el origen del frontend y la cabecera `X-CSRF-Token`.',
    },
    servers: [{ url: '/api/v1' }],
  });
}
