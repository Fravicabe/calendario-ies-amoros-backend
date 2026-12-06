import { z } from '../../lib/zod.js';
import { LOCALES, ROLES } from '../users/model.js';
import { PASSWORD_MAX_LENGTH } from './password.js';
import { LINK_TOKEN_PATTERN } from '../../lib/crypto.js';

export const loginBody = z
  .strictObject({
    email: z.string().trim().min(1).max(254).openapi({ example: 'ana.garcia@alu.edu.gva.es' }),
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
  })
  .openapi('LoginRequest');

export const changePasswordBody = z
  .strictObject({
    currentPassword: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    // La longitud se comprueba en la política para dar un error concreto.
    newPassword: z.string().openapi({ description: 'Entre 12 y 128 caracteres, no filtrada.' }),
  })
  .openapi('ChangePasswordRequest');

export const activateBody = z
  .strictObject({
    token: z
      .string()
      .regex(LINK_TOKEN_PATTERN)
      .openapi({ description: 'Token del enlace de invitación (lo que va tras `#`).' }),
    password: z.string().openapi({ description: 'Entre 12 y 128 caracteres, no filtrada.' }),
  })
  .openapi('ActivateRequest');

export const userResponse = z
  .object({
    id: z.string(),
    role: z.enum(ROLES),
    name: z.string(),
    email: z.string(),
    locale: z.enum(LOCALES),
    headOfStudies: z.boolean().openapi({
      description:
        'Profesor con permiso de jefatura de estudios: usa el panel y ve todos los cursos.',
    }),
  })
  .openapi('User');

export const sessionResponse = z
  .object({ user: userResponse, csrfToken: z.string() })
  .openapi('SessionResponse', {
    description: 'Además fija la cookie de sesión `__Host-sid` (HttpOnly).',
  });

export const csrfResponse = z.object({ csrfToken: z.string() }).openapi('CsrfResponse');

export const myCourseResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    academicYear: z.string().openapi({ example: '2026-2027' }),
    roles: z.array(z.enum(['student', 'delegate', 'subdelegate', 'teacher', 'tutor'])),
    delegateSubjects: z.array(z.object({ id: z.string(), name: z.string() })).openapi({
      description:
        'Asignaturas en las que el delegado y el subdelegado pueden publicar exámenes y entregas. Solo para profesorado, delegado y subdelegado; vacío para el resto del alumnado.',
    }),
  })
  .openapi('MyCourse');

export const meResponse = z
  .object({ user: userResponse, csrfToken: z.string(), courses: z.array(myCourseResponse) })
  .openapi('MeResponse');
