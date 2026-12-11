import { isIsoDate } from '../../lib/dates.js';
import { objectIdSchema } from '../../lib/ids.js';
import { pageQuery, pageSchema } from '../../lib/pagination.js';
import { z } from '../../lib/zod.js';
import {
  LEGACY_ACTIONS,
  LEGACY_CONDITIONS,
  LEGACY_KINDS,
  LEGACY_STATUSES,
  MAX_PHOTOS,
  REQUEST_STATUSES,
  RETURN_CONDITIONS,
} from './model.js';

const name = z.string().trim().min(1).max(100);
const description = z.string().trim().max(1000);
const kind = z.enum(LEGACY_KINDS).openapi({
  description: '`loan`: préstamo hasta final de curso. `gift`: donación definitiva.',
});
const condition = z.enum(LEGACY_CONDITIONS).openapi({
  description: 'Estado de conservación: nuevo, bueno, usado o desgastado.',
});
const location = z.string().trim().min(1).max(100).openapi({ example: 'Biblioteca' });
const estimatedValueCents = z
  .number()
  .int()
  .min(0)
  .max(100_000_00)
  .openapi({ description: 'Valor aproximado en céntimos, para el ahorro estimado (RF-L04).' });
const reason = z.string().trim().min(1).max(300);

export const createItemBody = z
  .object({
    name,
    description: description.default(''),
    kind,
    condition,
    subjectId: objectIdSchema,
    courseId: objectIdSchema.openapi({
      description: 'Curso del donante: da la promoción («2º DAW, promoción 2025-2026»).',
    }),
    noPeopleDeclared: z.literal(true).openapi({
      description: 'El alumno declara que en las fotos no salen personas.',
    }),
  })
  .strict()
  .openapi('CreateLegacyItemRequest');

export const registerItemBody = z
  .object({
    name,
    description: description.default(''),
    kind,
    condition,
    subjectId: objectIdSchema,
    courseId: objectIdSchema.openapi({
      description: 'Curso en el que se imparte la asignatura (y del donante, si lo hay).',
    }),
    donorId: objectIdSchema.nullable().default(null).openapi({
      description:
        'Alumno del curso que lo ha donado. `null` si no se sabe o lo da el centro: entonces no hay promoción ni cuenta para el ranking.',
    }),
    location,
    estimatedValueCents: estimatedValueCents.optional(),
    noPeopleDeclared: z.literal(true).openapi({
      description: 'Quien lo registra declara que en las fotos no salen personas.',
    }),
  })
  .strict()
  .openapi('RegisterLegacyItemRequest', {
    description: 'Quien gestiona registra un objeto que ya tiene: queda disponible al momento.',
  });

const option = z.object({ id: z.string(), name: z.string() });

export const registerCoursesResponse = z
  .object({
    items: z.array(option.extend({ academicYear: z.string(), subjects: z.array(option) })),
  })
  .openapi('LegacyRegisterCourses', {
    description: 'Cursos (y sus asignaturas) en los que puedo registrar objetos.',
  });

export const courseStudentsResponse = z
  .object({ items: z.array(option) })
  .openapi('LegacyCourseStudents', { description: 'Alumnado del curso, para elegir donante.' });

export const updateItemBody = z
  .object({
    name,
    description,
    kind,
    condition,
    location,
    estimatedValueCents: estimatedValueCents.nullable(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { error: 'Nada que cambiar' })
  .openapi('UpdateLegacyItemRequest', {
    description: '`location` y `estimatedValueCents` solo los cambia quien gestiona.',
  });

export const approveItemBody = z
  .object({ location, estimatedValueCents: estimatedValueCents.optional() })
  .strict()
  .openapi('ApproveLegacyItemRequest');

export const reasonBody = z.object({ reason }).strict().openapi('LegacyReasonRequest');

export const listItemsQuery = pageQuery
  .extend({
    status: z.enum(LEGACY_STATUSES).optional().openapi({
      description: 'El alumnado solo puede pedir `available` (o cualquiera con `mine=true`).',
    }),
    courseId: objectIdSchema.optional().openapi({
      description: 'Objetos de las asignaturas que se imparten en ese curso este año.',
    }),
    subject: z.string().trim().min(1).max(100).optional().openapi({
      description: 'Nombre de la asignatura (sin distinguir mayúsculas ni tildes).',
    }),
    q: z.string().trim().min(1).max(100).optional().openapi({ description: 'Busca en el nombre.' }),
    mine: z
      .enum(['true', 'false'])
      .optional()
      .transform((v) => v === 'true')
      .openapi({ description: 'Solo los que he propuesto yo.' }),
  })
  .strict();

const person = z.object({ id: z.string(), name: z.string() });

export const legacyItemResponse = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    kind,
    condition,
    subjectName: z.string(),
    relatedCourses: z
      .array(z.object({ id: z.string(), name: z.string() }))
      .openapi({ description: 'Cursos de este año con una asignatura del mismo nombre.' }),
    promotion: z
      .object({ courseName: z.string(), academicYear: z.string() })
      .nullable()
      .openapi({ description: '`null` si lo registró quien gestiona sin donante.' }),
    status: z.enum(LEGACY_STATUSES),
    location: z.string().nullable(),
    photoIds: z.array(z.string()).max(MAX_PHOTOS),
    mine: z.boolean().openapi({ description: 'Lo propuse yo.' }),
    canManage: z.boolean().openapi({ description: 'Puedo aprobarlo, entregarlo, recogerlo...' }),
    createdAt: z.string(),
    // Solo para el profesorado y la administración (RF-L02).
    donor: person.nullable().optional(),
    estimatedValueCents: z.number().int().nullable().optional(),
    history: z
      .array(
        z.object({
          at: z.string(),
          action: z.enum(LEGACY_ACTIONS),
          by: person,
          note: z.string().nullable(),
        }),
      )
      .optional(),
  })
  .openapi('LegacyItem', {
    description:
      'El alumnado nunca recibe `donor`, `estimatedValueCents` ni `history`: solo la promoción donante.',
  });

export const legacyItemPage = pageSchema(legacyItemResponse).openapi('LegacyItemPage');

export const photoParams = z.object({
  id: objectIdSchema.openapi({ param: { name: 'id', in: 'path' } }),
  photoId: objectIdSchema.openapi({ param: { name: 'photoId', in: 'path' } }),
});

export type CreateItemBody = z.infer<typeof createItemBody>;
export type RegisterItemBody = z.infer<typeof registerItemBody>;
export type UpdateItemBody = z.infer<typeof updateItemBody>;
export type ApproveItemBody = z.infer<typeof approveItemBody>;
export type ListItemsQuery = z.infer<typeof listItemsQuery>;
export type LegacyItemResponse = z.infer<typeof legacyItemResponse>;

// --- Peticiones, entregas y devoluciones (L3, L4) ---

export const requestItemBody = z
  .object({ reason: reason.openapi({ example: 'No tengo el libro y empiezo 2º DAW' }) })
  .strict()
  .openapi('RequestLegacyItemRequest');

const isoDate = z.string().refine(isIsoDate);

export const handoverBody = z
  .object({
    requestId: objectIdSchema,
    dueDate: isoDate.optional().openapi({
      description:
        'Solo préstamos. Por defecto, el 30 de junio del curso académico. Como mucho, dentro de un año.',
    }),
    skipReason: reason.optional().openapi({
      description: 'Obligatorio si la petición no es la primera de la cola.',
    }),
  })
  .strict()
  .openapi('HandoverLegacyItemRequest');

export const returnLoanBody = z
  .object({
    condition: z.enum(RETURN_CONDITIONS).openapi({
      description: '`ok`: vuelve al catálogo. `damaged`: se retira.',
    }),
    note: reason.optional(),
  })
  .strict()
  .openapi('ReturnLegacyLoanRequest');

export const listLoansQuery = z
  .object({ status: z.enum(['active', 'overdue']).default('active') })
  .strict();

export const legacyRequestResponse = z
  .object({
    id: z.string(),
    item: z.object({ id: z.string(), name: z.string(), kind }),
    status: z.enum(REQUEST_STATUSES),
    reason: z.string(),
    createdAt: z.string(),
    position: z
      .number()
      .int()
      .nullable()
      .openapi({ description: 'Puesto en la cola (1 = la siguiente). Solo si está pendiente.' }),
    activeLoans: z.number().int().optional().openapi({
      description: 'Préstamos activos de quien pide (solo para quien gestiona).',
    }),
    student: person.optional(),
  })
  .openapi('LegacyRequest');

export const legacyLoanResponse = z
  .object({
    id: z.string(),
    item: z.object({ id: z.string(), name: z.string(), kind }),
    kind,
    handedAt: z.string(),
    dueDate: z.string().nullable(),
    overdue: z.boolean(),
    returnedAt: z.string().nullable(),
    returnCondition: z.enum(RETURN_CONDITIONS).nullable(),
    note: z.string().nullable(),
    student: person.optional(),
    handedBy: person.optional(),
  })
  .openapi('LegacyLoan');

export const legacyMeResponse = z
  .object({
    items: z.array(legacyItemResponse).openapi({ description: 'Lo que he propuesto.' }),
    requests: z.array(legacyRequestResponse).openapi({ description: 'Mis peticiones pendientes.' }),
    loans: z.array(legacyLoanResponse).openapi({ description: 'Lo que he recibido.' }),
    activeLoans: z.number().int(),
    maxActiveLoans: z.number().int(),
    pendingRequests: z.number().int(),
    maxPendingRequests: z.number().int(),
    overdue: z.boolean().openapi({ description: 'Tengo un préstamo vencido: no puedo pedir.' }),
    remindReturns: z.boolean().openapi({
      description: 'Mostrar el aviso de devoluciones: faltan 30 días o menos, o hay algo vencido.',
    }),
  })
  .openapi('LegacyMe');

export const legacyStudentHistory = z
  .object({
    student: person,
    items: z.array(legacyItemResponse),
    requests: z.array(legacyRequestResponse),
    loans: z.array(legacyLoanResponse),
  })
  .openapi('LegacyStudentHistory');

export type HandoverBody = z.infer<typeof handoverBody>;
export type ReturnLoanBody = z.infer<typeof returnLoanBody>;
export type LegacyRequestResponse = z.infer<typeof legacyRequestResponse>;
export type LegacyLoanResponse = z.infer<typeof legacyLoanResponse>;

// --- Calendario, panel y ranking (L5, RF-L04, RF-L06) ---

export const summaryQuery = z.object({ courseId: objectIdSchema }).strict();

export const legacySummaryResponse = z
  .object({
    items: z.array(z.object({ subjectName: z.string(), count: z.number().int() })),
  })
  .openapi('LegacySummary');

export const legacyStatsResponse = z
  .object({
    donated: z.number().int().openapi({ description: 'Objetos aprobados alguna vez.' }),
    available: z.number().int(),
    pendingApproval: z.number().int(),
    handedOver: z.number().int().openapi({ description: 'Entregas (préstamos y donaciones).' }),
    activeLoans: z.number().int(),
    overdueLoans: z.number().int(),
    savingsCents: z
      .number()
      .int()
      .openapi({ description: 'Ahorro estimado para las familias, en céntimos.' }),
  })
  .openapi('LegacyStats');

export const legacyRankingResponse = z
  .object({
    items: z.array(
      z.object({
        position: z.number().int(),
        courseName: z.string(),
        academicYear: z.string(),
        donated: z.number().int(),
      }),
    ),
  })
  .openapi('LegacyRanking', {
    description: 'Como mucho las 3 primeras promociones; nunca las que no han donado.',
  });
