import { trusted, type Types } from 'mongoose';
import type { Logger } from 'pino';
import { AppError } from '../../lib/errors.js';
import { uniqueIds } from '../../lib/ids.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { createInvitation, type InvitationDeps } from '../auth/invitation.service.js';
import { User, type Locale, type UserStatus } from './model.js';
import { reopenRetiredAccount, restoreRetiredAccount } from './retired.service.js';

export interface TeacherResponse {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  locale: Locale;
  headOfStudies: boolean;
  legacyManager: boolean;
}

interface TeacherDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  status: UserStatus;
  locale: Locale;
  headOfStudies?: { grantedBy: Types.ObjectId; grantedAt: Date } | null | undefined;
  legacyManager?: { grantedBy: Types.ObjectId; grantedAt: Date } | null | undefined;
}

export const toTeacherResponse = (t: TeacherDoc): TeacherResponse => ({
  id: t._id.toString(),
  name: t.name,
  email: t.email,
  status: t.status,
  locale: t.locale,
  headOfStudies: Boolean(t.headOfStudies),
  legacyManager: Boolean(t.legacyManager),
});

const teacherNotFound = () => new AppError(404, 'NOT_FOUND', 'Profesor no encontrado');

/**
 * Da o quita el permiso de jefatura de estudios (P9). Solo a profesores que no estén
 * desactivados; puede haber varios a la vez. Quitarlo tiene efecto en la siguiente
 * petición de esa persona, porque los permisos se calculan en cada una.
 */
export function setHeadOfStudies(
  teacherId: Types.ObjectId,
  grant: boolean,
  by: Types.ObjectId,
  now: Date = new Date(),
): Promise<TeacherResponse> {
  return setTeacherPermission('headOfStudies', teacherId, grant, by, now);
}

/** Igual para los responsables de Legado (spec 002). */
export function setLegacyManager(
  teacherId: Types.ObjectId,
  grant: boolean,
  by: Types.ObjectId,
  now: Date = new Date(),
): Promise<TeacherResponse> {
  return setTeacherPermission('legacyManager', teacherId, grant, by, now);
}

async function setTeacherPermission(
  field: 'headOfStudies' | 'legacyManager',
  teacherId: Types.ObjectId,
  grant: boolean,
  by: Types.ObjectId,
  now: Date,
): Promise<TeacherResponse> {
  const filter = {
    _id: teacherId,
    role: 'teacher' as const,
    status: trusted({ $ne: 'disabled' as const }),
  };
  const options = { returnDocument: 'after' as const };
  const teacher = grant
    ? await User.findOneAndUpdate(
        filter,
        { $set: { [field]: { grantedBy: by, grantedAt: now } } },
        options,
      ).lean<TeacherDoc>()
    : await User.findOneAndUpdate(filter, { $unset: { [field]: 1 } }, options).lean<TeacherDoc>();
  if (!teacher) throw teacherNotFound();
  return toTeacherResponse(teacher);
}

/**
 * Comprueba que todos los identificadores son profesores que no están desactivados.
 * Un alumno nunca puede ser tutor ni impartir una asignatura.
 */
export async function assertTeachers(ids: readonly Types.ObjectId[]): Promise<void> {
  const unique = uniqueIds(ids.map((id) => id.toString()));
  if (unique.length === 0) return;
  const found = await User.countDocuments({
    _id: trusted({ $in: unique }),
    role: 'teacher',
    status: trusted({ $ne: 'disabled' }),
  });
  if (found !== unique.length) {
    throw new AppError(400, 'INVALID_TEACHER', 'Alguna de las personas indicadas no es profesor');
  }
}

export async function listTeachers(query: {
  cursor?: string | undefined;
  limit: number;
}): Promise<Page<TeacherResponse>> {
  const docs = await User.find({ role: 'teacher', ...afterCursor(query.cursor) })
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean<TeacherDoc[]>();
  return toPage(docs, query.limit, toTeacherResponse);
}

export interface NewTeacherResult {
  teacher: TeacherResponse;
  invitation: { sent: boolean; expiresAt: Date; link?: string };
}

const emailInUse = () => new AppError(409, 'EMAIL_IN_USE', 'Ya hay una cuenta con ese correo');

/**
 * Da de alta un profesor como invitado y le envía la invitación. Si el correo no sale, se
 * devuelve el enlace para que la administración se lo haga llegar por otra vía. Si la
 * invitación no se puede crear (límite diario), la cuenta no se queda a medias.
 */
export async function createTeacher(
  input: { name: string; email: string; locale: Locale },
  createdBy: Types.ObjectId,
  deps: InvitationDeps & { logger: Pick<Logger, 'warn'> },
): Promise<NewTeacherResult> {
  return createStaffAccount(input, 'teacher', createdBy, deps);
}

/**
 * Alta de una cuenta de profesorado o de administración, con su invitación. Si el correo es
 * de una cuenta retirada, se reabre con el rol y el nombre nuevos en lugar de rechazarlo.
 */
export async function createStaffAccount(
  input: { name: string; email: string; locale: Locale },
  role: 'teacher' | 'admin',
  createdBy: Types.ObjectId,
  deps: InvitationDeps & { logger: Pick<Logger, 'warn'> },
): Promise<NewTeacherResult> {
  const existing = await User.findOne({ email: eq(input.email) }).lean();
  let teacher;
  let undo: () => Promise<unknown>;
  if (existing) {
    if (existing.status !== 'disabled') throw emailInUse();
    const now = (deps.now ?? (() => new Date()))();
    teacher = await reopenRetiredAccount(existing, role, input, now);
    if (!teacher) throw emailInUse();
    undo = () => restoreRetiredAccount(existing);
  } else {
    try {
      teacher = await User.create({ ...input, role, status: 'invited' });
    } catch (error) {
      if (isDuplicateKeyError(error)) throw emailInUse();
      throw error;
    }
    const id = teacher._id;
    undo = () => User.deleteOne({ _id: id, status: 'invited' });
  }

  try {
    const invitation = await createInvitation(teacher, createdBy, deps);
    return {
      teacher: toTeacherResponse(teacher),
      invitation: {
        sent: invitation.sent,
        expiresAt: invitation.expiresAt,
        ...(invitation.sent ? {} : { link: invitation.link }),
      },
    };
  } catch (error) {
    await undo();
    throw error;
  }
}
