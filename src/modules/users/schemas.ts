import { pageSchema } from '../../lib/pagination.js';
import {
  isInstitutionalEmail,
  STAFF_EMAIL_DOMAIN,
  STUDENT_EMAIL_DOMAIN,
} from '../../lib/validators.js';
import { z } from '../../lib/zod.js';
import { LOCALES, USER_STATUSES } from './model.js';

export const teacherResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    status: z.enum(USER_STATUSES),
    locale: z.enum(LOCALES),
    headOfStudies: z
      .boolean()
      .openapi({ description: 'Tiene el permiso de jefatura de estudios.' }),
    legacyManager: z.boolean().openapi({ description: 'Es responsable de Legado.' }),
  })
  .openapi('Teacher');

export const teacherPage = pageSchema(teacherResponse).openapi('TeacherPage');

/** Correo del profesorado: en minúsculas y del dominio `@edu.gva.es`. */
export const staffEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((email) => isInstitutionalEmail(email, STAFF_EMAIL_DOMAIN))
  .openapi({ example: 'luis.martinez@edu.gva.es' });

/**
 * Correo de la primera cuenta de administración: del personal (`@edu.gva.es`) o, mientras
 * no haya otra persona, de un alumno (`@alu.edu.gva.es`) que la cederá desde el panel.
 */
export const firstAdminEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .refine(
    (email) =>
      isInstitutionalEmail(email, STAFF_EMAIL_DOMAIN) ||
      isInstitutionalEmail(email, STUDENT_EMAIL_DOMAIN),
  )
  .openapi({ example: 'jefatura@edu.gva.es' });

export const createTeacherBody = z
  .strictObject({
    name: z.string().trim().min(1).max(100).openapi({ example: 'Luis Martínez' }),
    email: staffEmailSchema,
    locale: z.enum(LOCALES).default('es'),
  })
  .openapi('CreateTeacherRequest');

export const newTeacherResponse = z
  .object({
    teacher: teacherResponse,
    invitation: z.object({
      sent: z.boolean(),
      expiresAt: z.iso.datetime(),
      link: z.string().optional().openapi({
        description:
          'Solo si el correo no se pudo enviar: enlace para entregarlo por otra vía. Es secreto.',
      }),
    }),
  })
  .openapi('NewTeacherResponse');

export const adminResponse = teacherResponse.openapi('Admin');
export const adminPage = pageSchema(adminResponse).openapi('AdminPage');

export const createAdminBody = createTeacherBody.openapi('CreateAdminRequest');

export const newAdminResponse = z
  .object({
    admin: adminResponse,
    invitation: newTeacherResponse.shape.invitation,
  })
  .openapi('NewAdminResponse');
