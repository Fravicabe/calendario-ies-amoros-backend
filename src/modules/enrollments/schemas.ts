import { objectIdSchema } from '../../lib/ids.js';
import { pageSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import { LOCALES, USER_STATUSES } from '../users/model.js';

/** Un profesor puede pegar la lista de un grupo entero de una vez. */
export const MAX_ADMISSION_EMAILS = 100;

export const ADMISSION_STATUSES = ['invited', 'enrolled', 'already_enrolled', 'rejected'] as const;
export const REJECTION_REASONS = [
  'INVALID_EMAIL',
  'DUPLICATE',
  'ACCOUNT_DISABLED',
  'NOT_A_STUDENT',
  'TOO_MANY_INVITATIONS',
] as const;
export type AdmissionStatus = (typeof ADMISSION_STATUSES)[number];
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const admitStudentsBody = z
  .strictObject({
    emails: z
      .array(z.string().max(320))
      .min(1)
      .max(MAX_ADMISSION_EMAILS)
      .openapi({
        description:
          'Correos `@alu.edu.gva.es`. Los que no sean válidos se rechazan uno a uno sin parar el resto.',
        example: ['ana.garcia@alu.edu.gva.es'],
      }),
    subjectIds: z.array(objectIdSchema).max(60).optional().openapi({
      description: 'Asignaturas del curso que cursan. Sin indicar: todas las del curso.',
    }),
    locale: z
      .enum(LOCALES)
      .default('es')
      .openapi({ description: 'Idioma del correo de invitación de las cuentas nuevas.' }),
  })
  .openapi('AdmitStudentsRequest');

export const invitationInfo = z
  .object({
    sent: z.boolean(),
    expiresAt: z.iso.datetime(),
    link: z.string().optional().openapi({
      description: 'Solo si el correo no salió o se pidió el enlace. Es secreto: no se registra.',
    }),
  })
  .openapi('InvitationInfo');

export const admissionResult = z
  .object({
    email: z.string(),
    status: z.enum(ADMISSION_STATUSES),
    reason: z.enum(REJECTION_REASONS).optional(),
    studentId: z.string().optional(),
    invitation: invitationInfo.optional(),
  })
  .openapi('AdmissionResult');

export const admissionResponse = z
  .object({
    results: z.array(admissionResult),
    summary: z.object({
      invited: z.number(),
      enrolled: z.number(),
      alreadyEnrolled: z.number(),
      rejected: z.number(),
    }),
  })
  .openapi('AdmissionResponse', {
    description: 'Un resultado por correo, en el mismo orden en que se enviaron.',
  });

export const courseStudent = z
  .object({
    id: z.string(),
    name: z.string(),
    email: z.string(),
    status: z.enum(USER_STATUSES),
    subjectIds: z.array(z.string()),
  })
  .openapi('CourseStudent');

export const courseStudentPage = pageSchema(courseStudent).openapi('CourseStudentPage');

export const renameStudentBody = z
  .strictObject({
    name: z.string().trim().min(1).max(100).openapi({ example: 'Ana García López' }),
  })
  .openapi('RenameStudentRequest', {
    description: 'Nombre real del alumno: el que sale del correo suele ser una abreviatura.',
  });

export const resendInvitationBody = z
  .strictObject({
    deliver: z.enum(['email', 'link']).default('email').openapi({
      description: '`link`: no envía correo y devuelve el enlace (por ejemplo, para un QR).',
    }),
  })
  .openapi('ResendInvitationRequest');

export type AdmitStudentsInput = z.infer<typeof admitStudentsBody>;
export type AdmissionResult = z.infer<typeof admissionResult>;
export type AdmissionResponse = z.infer<typeof admissionResponse>;
export type CourseStudent = z.infer<typeof courseStudent>;
export type RenameStudentInput = z.infer<typeof renameStudentBody>;
export type InvitationInfo = z.infer<typeof invitationInfo>;
