import { z } from '../../lib/zod.js';
import { LOCALES, ROLES } from '../users/model.js';
import { PASSWORD_MAX_LENGTH } from './password.js';
import { LINK_TOKEN_PATTERN } from '../../lib/crypto.js';

export const loginBody = z
  .strictObject({
    email: z.string().trim().min(1).max(254).openapi({ example: 'ana.garcia@alu.edu.gva.es' }),
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    code: z.string().trim().min(1).max(32).optional().openapi({
      description:
        'Solo si la cuenta tiene verificación en dos pasos: código de 6 dígitos de la aplicación o uno de recuperación (`xxxxx-xxxxx`).',
    }),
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
    name: z.string().trim().min(1).max(100).optional().openapi({
      description:
        'Nombre y apellidos reales. Sin indicar se queda el provisional (en el alumnado, sale del correo). El profesorado del curso puede corregirlo después.',
      example: 'Ana García López',
    }),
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
    legacyManager: z.boolean().openapi({
      description: 'Profesor responsable de Legado: gestiona todos los objetos.',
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
    delegatesCanPublish: z.boolean().openapi({
      description:
        'Si el tutor deja al delegado y al subdelegado publicar exámenes y entregas del curso. Solo para profesorado, delegado y subdelegado; false para el resto del alumnado.',
    }),
    delegateSubjects: z.array(z.object({ id: z.string(), name: z.string() })).openapi({
      description:
        'Asignaturas en las que publica quien pide la sesión como delegado o subdelegado: todas las del curso si el tutor se lo permite. Vacío para el resto.',
    }),
  })
  .openapi('MyCourse');

export const meResponse = z
  .object({ user: userResponse, csrfToken: z.string(), courses: z.array(myCourseResponse) })
  .openapi('MeResponse');

export const twoFactorStatusResponse = z
  .object({ enabled: z.boolean(), recoveryCodesLeft: z.number().int() })
  .openapi('TwoFactorStatus');

export const twoFactorSetupBody = z
  .strictObject({ password: z.string().min(1).max(PASSWORD_MAX_LENGTH) })
  .openapi('TwoFactorSetupRequest');

export const twoFactorSetupResponse = z
  .object({
    secret: z.string().openapi({ description: 'Clave en base32 para escribirla a mano.' }),
    otpauthUri: z.string().openapi({ description: 'Enlace `otpauth://` (también para el QR).' }),
  })
  .openapi('TwoFactorSetup');

export const twoFactorEnableBody = z
  .strictObject({
    code: z
      .string()
      .trim()
      .regex(/^\d{6}$/),
  })
  .openapi('TwoFactorEnableRequest');

export const twoFactorEnableResponse = z
  .object({
    recoveryCodes: z.array(z.string()).openapi({
      description: 'Ocho códigos de un solo uso. Solo se muestran esta vez.',
    }),
  })
  .openapi('TwoFactorEnabled');

export const twoFactorDisableBody = z
  .strictObject({
    password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
    code: z.string().trim().min(1).max(32),
  })
  .openapi('TwoFactorDisableRequest');
