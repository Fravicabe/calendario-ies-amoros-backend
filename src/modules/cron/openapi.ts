import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from '../../lib/zod.js';
import { errorResponses, json } from '../../openapi/common.js';

const retryReport = z
  .object({
    candidates: z
      .number()
      .int()
      .openapi({ description: 'Invitaciones fallidas que se intentaron.' }),
    sent: z.number().int(),
    failed: z.number().int(),
    aborted: z.boolean().openapi({ description: 'Se cortó por fallos seguidos del correo.' }),
  })
  .openapi('CronInvitationsReport');

const backupReport = z
  .object({
    pathname: z.string().openapi({ example: 'backups/calendario-2026-12-06.json.gz' }),
    bytes: z.number().int(),
    counts: z
      .record(z.string(), z.number().int())
      .openapi({ description: 'Documentos copiados por colección.' }),
    deleted: z.number().int().openapi({ description: 'Copias antiguas borradas.' }),
  })
  .openapi('CronBackupReport');

export function registerCronPaths(registry: OpenAPIRegistry): void {
  registry.registerComponent('securitySchemes', 'cron', {
    type: 'http',
    scheme: 'bearer',
    description: 'Solo para Vercel Cron: `Authorization: Bearer <CRON_SECRET>`.',
  });
  registry.registerPath({
    method: 'get',
    path: '/cron/invitations',
    tags: ['Tareas programadas'],
    summary: 'Reintenta las invitaciones cuyo correo falló',
    description:
      'Lo llama Vercel Cron una vez al día (no es para el frontend). Envía una invitación nueva a las cuentas pendientes cuyo correo falló, hasta 50 por ejecución y 3 intentos por cuenta. No gasta el cupo diario del profesor.',
    security: [{ cron: [] }],
    responses: { 200: json('Resumen de la ejecución.', retryReport), ...errorResponses(401) },
  });
  registry.registerPath({
    method: 'get',
    path: '/cron/backup',
    tags: ['Tareas programadas'],
    summary: 'Copia de seguridad de los datos',
    description:
      'Lo llama Vercel Cron cada domingo (no es para el frontend). Guarda un JSON comprimido en un almacén Vercel Blob privado y conserva las 4 últimas copias. No incluye contraseñas, enlaces iCal, invitaciones ni sesiones.',
    security: [{ cron: [] }],
    responses: { 200: json('Resumen de la copia.', backupReport), ...errorResponses(401) },
  });
}
