import { trusted, Types } from 'mongoose';
import { authorize, type Actor } from '../../authz/index.js';
import { mapWithLimit } from '../../lib/concurrency.js';
import { AppError } from '../../lib/errors.js';
import { toObjectIds } from '../../lib/ids.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { isInstitutionalEmail, STUDENT_EMAIL_DOMAIN } from '../../lib/validators.js';
import {
  createInvitation,
  expirePendingInvitations,
  type InvitationDeps,
  type InvitationResult,
} from '../auth/invitation.service.js';
import { Course } from '../courses/model.js';
import { courseNotFound } from '../courses/service.js';
import { Subject } from '../subjects/model.js';
import { User, type Locale } from '../users/model.js';
import {
  reopenRetiredAccount,
  restoreRetiredAccount,
  type RetiredSnapshot,
} from '../users/retired.service.js';
import { Enrollment } from './model.js';
import type {
  AdmissionResponse,
  AdmissionResult,
  AdmitStudentsInput,
  CourseStudent,
  InvitationInfo,
  RejectionReason,
} from './schemas.js';

/** Correos que se envían a la vez: suficiente para 30 alumnos en pocos segundos. */
const MAIL_CONCURRENCY = 5;

/**
 * Nombre provisional a partir del correo (`ana.garcia3@...` → "Ana Garcia"), porque el
 * profesor solo escribe correos. Se muestra al profesorado hasta que haya otro mejor.
 */
export function nameFromEmail(email: string): string {
  const local = email.split('@')[0] ?? '';
  const words = local
    .split(/[._%+-]+/)
    .map((w) => w.replace(/\d+/g, ''))
    .filter((w) => w.length > 0)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1));
  return (words.length > 0 ? words.join(' ') : local).slice(0, 100);
}

function toInvitationInfo(result: InvitationResult, includeLink: boolean): InvitationInfo {
  return {
    sent: result.sent,
    expiresAt: result.expiresAt.toISOString(),
    ...(includeLink || !result.sent ? { link: result.link } : {}),
  };
}

async function activeCourse(courseId: Types.ObjectId) {
  const course = await Course.findById(courseId);
  if (!course) throw courseNotFound();
  if (course.archived) {
    throw new AppError(409, 'COURSE_ARCHIVED', 'El curso está archivado y no admite cambios');
  }
  return course;
}

/** Asignaturas indicadas (deben ser del curso) o, si no se indican, todas las del curso. */
async function subjectsFor(
  courseId: Types.ObjectId,
  requested: readonly string[] | undefined,
): Promise<Types.ObjectId[]> {
  if (requested === undefined) {
    const all = await Subject.find({ courseIds: courseId }, { _id: 1 }).lean();
    return all.map((s) => s._id);
  }
  const ids = toObjectIds(requested);
  const found = await Subject.countDocuments({ _id: trusted({ $in: ids }), courseIds: courseId });
  if (found !== ids.length) {
    throw new AppError(400, 'INVALID_SUBJECT', 'Alguna asignatura no se imparte en este curso');
  }
  return ids;
}

const rejected = (email: string, reason: RejectionReason): AdmissionResult => ({
  email,
  status: 'rejected',
  reason,
});

interface AdmissionContext {
  courseId: Types.ObjectId;
  subjectIds: Types.ObjectId[];
  locale: Locale;
  admittedBy: Types.ObjectId;
  deps: InvitationDeps;
}

type ExistingUser = RetiredSnapshot & { email: string; status: string };

async function admitExisting(
  email: string,
  user: ExistingUser,
  ctx: AdmissionContext,
): Promise<AdmissionResult> {
  if (user.status === 'disabled') return admitRetired(email, user, ctx);
  if (user.role !== 'student') return rejected(email, 'NOT_A_STUDENT');
  const studentId = user._id.toString();
  try {
    await Enrollment.create({
      studentId: user._id,
      courseId: ctx.courseId,
      subjectIds: ctx.subjectIds,
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) return { email, status: 'already_enrolled', studentId };
    throw error;
  }
  return { email, status: 'enrolled', studentId };
}

/** Matricula a la cuenta ya invitada y le envía la invitación; si no se puede, `undo`. */
async function enrollAndInvite(
  email: string,
  user: { _id: Types.ObjectId; name: string; email: string; locale: Locale },
  ctx: AdmissionContext,
  undo: () => Promise<unknown>,
): Promise<AdmissionResult> {
  await Enrollment.create({
    studentId: user._id,
    courseId: ctx.courseId,
    subjectIds: ctx.subjectIds,
  });
  try {
    const invitation = await createInvitation(user, ctx.admittedBy, ctx.deps);
    return {
      email,
      status: 'invited',
      studentId: user._id.toString(),
      invitation: toInvitationInfo(invitation, false),
    };
  } catch (error) {
    // Sin invitación la cuenta no serviría: se deshace el alta para poder repetirla mañana.
    if (!(error instanceof AppError) || error.status !== 429) throw error;
    await Enrollment.deleteOne({ studentId: user._id, courseId: ctx.courseId });
    await undo();
    return rejected(email, 'TOO_MANY_INVITATIONS');
  }
}

/**
 * Correo de una cuenta retirada (por ejemplo, el alumno que fue administración provisional
 * y la cedió): se reabre como alumno invitado, conservando su nombre, y se matricula.
 */
async function admitRetired(
  email: string,
  user: ExistingUser,
  ctx: AdmissionContext,
): Promise<AdmissionResult> {
  const now = (ctx.deps.now ?? (() => new Date()))();
  const reopened = await reopenRetiredAccount(user, 'student', { locale: ctx.locale }, now);
  if (!reopened) return rejected(email, 'ACCOUNT_DISABLED');
  // Lo que tuviera de antes no se conserva: la matrícula es la de ahora.
  await Enrollment.deleteMany({ studentId: reopened._id });
  return enrollAndInvite(email, reopened, ctx, () => restoreRetiredAccount(user));
}

async function admitNew(email: string, ctx: AdmissionContext): Promise<AdmissionResult> {
  let user;
  try {
    user = await User.create({
      email,
      name: nameFromEmail(email),
      role: 'student',
      status: 'invited',
      locale: ctx.locale,
    });
  } catch (error) {
    // Otra petición lo acaba de crear: se trata como existente.
    if (!isDuplicateKeyError(error)) throw error;
    const existing = await User.findOne({ email: eq(email) }).lean();
    if (!existing) throw error;
    return admitExisting(email, existing, ctx);
  }

  const id = user._id;
  return enrollAndInvite(email, user, ctx, () => User.deleteOne({ _id: id, status: 'invited' }));
}

/**
 * Admite alumnos en un curso a partir de sus correos y devuelve un informe por correo.
 * - Correo no válido o de otro dominio, o repetido en la lista: rechazado.
 * - Cuenta existente: se matricula (si no lo estaba) sin nueva invitación.
 * - Cuenta retirada: se reabre como alumno invitado, se matricula y se le envía la invitación.
 * - Cuenta nueva: se crea como invitada, se matricula y se le envía la invitación.
 * La autorización (profesor que imparte en el curso) se comprueba antes.
 */
export async function admitStudents(
  courseId: Types.ObjectId,
  input: AdmitStudentsInput,
  admittedBy: Types.ObjectId,
  deps: InvitationDeps,
): Promise<AdmissionResponse> {
  await activeCourse(courseId);
  const ctx: AdmissionContext = {
    courseId,
    subjectIds: await subjectsFor(courseId, input.subjectIds),
    locale: input.locale,
    admittedBy,
    deps,
  };

  const seen = new Set<string>();
  const planned = input.emails.map((raw) => {
    const email = raw.trim().toLowerCase();
    if (!isInstitutionalEmail(email, STUDENT_EMAIL_DOMAIN)) {
      return rejected(raw.trim(), 'INVALID_EMAIL');
    }
    if (seen.has(email)) return rejected(email, 'DUPLICATE');
    seen.add(email);
    return email;
  });

  const existing = await User.find(
    { email: trusted({ $in: [...seen] }) },
    { role: 1, status: 1, email: 1, name: 1, locale: 1 },
  ).lean();
  const byEmail = new Map(existing.map((u) => [u.email, u]));

  const results = await mapWithLimit(planned, MAIL_CONCURRENCY, async (item) => {
    if (typeof item !== 'string') return item;
    const user = byEmail.get(item);
    return user ? admitExisting(item, user, ctx) : admitNew(item, ctx);
  });

  const count = (status: AdmissionResult['status']) =>
    results.filter((r) => r.status === status).length;
  return {
    results,
    summary: {
      invited: count('invited'),
      enrolled: count('enrolled'),
      alreadyEnrolled: count('already_enrolled'),
      rejected: count('rejected'),
    },
  };
}

/** Alumnado matriculado en el curso, con su estado (invitado o activo). */
export async function listCourseStudents(
  courseId: Types.ObjectId,
  query: { cursor?: string | undefined; limit: number },
): Promise<Page<CourseStudent>> {
  const enrollments = await Enrollment.find({ courseId, ...afterCursor(query.cursor) })
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean();
  const users = await User.find(
    { _id: trusted({ $in: enrollments.map((e) => e.studentId) }) },
    { name: 1, email: 1, status: 1 },
  ).lean();
  const byId = new Map(users.map((u) => [u._id.toString(), u]));

  const page = toPage(enrollments, query.limit, (e) => {
    const user = byId.get(e.studentId.toString());
    return user
      ? {
          id: user._id.toString(),
          name: user.name,
          email: user.email,
          status: user.status,
          subjectIds: e.subjectIds.map((id) => id.toString()),
        }
      : null;
  });
  // Una matrícula de un usuario borrado no se muestra.
  return { ...page, items: page.items.filter((s): s is CourseStudent => s !== null) };
}

/**
 * Cambia el nombre de un alumno del curso (el provisional sale del correo). Lo hace quien
 * puede admitir alumnado en ese curso; el nombre es de la cuenta, así que se ve en todos sus
 * cursos.
 */
export async function renameStudent(
  courseId: Types.ObjectId,
  studentId: Types.ObjectId,
  name: string,
): Promise<CourseStudent> {
  const enrollment = await Enrollment.findOne({ courseId, studentId }).lean();
  if (!enrollment) throw new AppError(404, 'STUDENT_NOT_FOUND', 'El alumno no está en este curso');
  // Sin save(): el documento llega sin `passwordHash` (select: false) y la validación de
  // cuentas activas lo daría por vacío. Se actualiza solo el nombre, con sus reglas.
  const user = await User.findOneAndUpdate(
    { _id: studentId, role: 'student' },
    { $set: { name } },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  if (!user) throw new AppError(404, 'STUDENT_NOT_FOUND', 'El alumno no está en este curso');
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    status: user.status,
    subjectIds: enrollment.subjectIds.map((id) => id.toString()),
  };
}

/**
 * Retira a un alumno del curso. Pierde el acceso en su siguiente petición, porque los
 * permisos se calculan en cada una. Si era delegado o subdelegado, deja de serlo.
 */
export async function removeStudent(
  courseId: Types.ObjectId,
  studentId: Types.ObjectId,
): Promise<void> {
  const { deletedCount } = await Enrollment.deleteOne({ courseId, studentId });
  if (deletedCount === 0) {
    throw new AppError(404, 'STUDENT_NOT_FOUND', 'El alumno no está en este curso');
  }
  await Promise.all([
    Course.updateOne({ _id: courseId, delegateId: studentId }, { $set: { delegateId: null } }),
    Course.updateOne(
      { _id: courseId, subdelegateId: studentId },
      { $set: { subdelegateId: null } },
    ),
  ]);
}

/**
 * Reenvía la invitación de una cuenta aún no activada, o devuelve el enlace sin enviarlo.
 * La puede pedir la administración o un profesor que imparte en algún curso del alumno o es su tutor;
 * a cualquier otro le responde 404. Solo vale el enlace nuevo.
 */
export async function resendInvitation(
  userId: Types.ObjectId,
  actor: Actor,
  deliver: 'email' | 'link',
  deps: InvitationDeps,
): Promise<InvitationInfo> {
  const user = await User.findById(userId);
  const courseIds =
    user?.role === 'student'
      ? (await Enrollment.find({ studentId: userId }, { courseId: 1 }).lean()).map((e) =>
          e.courseId.toString(),
        )
      : [];
  authorize(actor, { action: 'invitation:resend', courseIds });
  if (!user) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  if (user.status !== 'invited') {
    throw new AppError(409, 'NOT_INVITED', 'Esta cuenta ya está activada o desactivada');
  }

  const invitation = await createInvitation(user, new Types.ObjectId(actor.id), deps, {
    send: deliver === 'email',
  });
  await expirePendingInvitations(
    user._id,
    (deps.now ?? (() => new Date()))(),
    invitation.invitationId,
  );
  return toInvitationInfo(invitation, deliver === 'link');
}
