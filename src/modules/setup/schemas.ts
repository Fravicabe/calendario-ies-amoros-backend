import { z } from '../../lib/zod.js';
import { LOCALES } from '../users/model.js';
import { firstAdminEmailSchema } from '../users/schemas.js';

export const setupStatusResponse = z
  .object({
    available: z.boolean().openapi({
      description:
        'Hay `SETUP_SECRET` en el entorno y aún no hay ninguna cuenta de administración activa.',
    }),
  })
  .openapi('SetupStatus');

export const createFirstAdminBody = z
  .strictObject({
    secret: z.string().min(1).max(200).openapi({ description: 'Valor de `SETUP_SECRET`.' }),
    name: z.string().trim().min(1).max(100).openapi({ example: 'Jefatura de Estudios' }),
    email: firstAdminEmailSchema,
    locale: z.enum(LOCALES).default('es'),
  })
  .openapi('CreateFirstAdminRequest');

export const firstAdminResponse = z
  .object({
    link: z.string().openapi({
      description: 'Enlace para elegir la contraseña. Es secreto y caduca en 7 días.',
    }),
    expiresAt: z.iso.datetime(),
  })
  .openapi('FirstAdminResponse');
