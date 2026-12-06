import { trusted, type Types } from 'mongoose';
import type { Logger } from 'pino';
import { AppError } from '../../lib/errors.js';
import { uniqueIds } from '../../lib/ids.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { createInvitation, type InvitationDeps } from '../auth/invitation.service.js';
import { User, type Locale, type UserStatus } from './model.js';

export interface TeacherResponse {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  locale: Locale;
}

interface TeacherDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  status: UserStatus;
  locale: Locale;
}

export const toTeacherResponse = (t: TeacherDoc): TeacherResponse => ({
  id: t._id.toString(),
  name: t.name,
  email: t.email,
  status: t.status,
  locale: t.locale,
});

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

/** Alta de una cuenta de profesorado o de administración, con su invitación. */
export async function createStaffAccount(
  input: { name: string; email: string; locale: Locale },
  role: 'teacher' | 'admin',
  createdBy: Types.ObjectId,
  deps: InvitationDeps & { logger: Pick<Logger, 'warn'> },
): Promise<NewTeacherResult> {
  if (await User.exists({ email: eq(input.email) })) throw emailInUse();
  let teacher;
  try {
    teacher = await User.create({ ...input, role, status: 'invited' });
  } catch (error) {
    if (isDuplicateKeyError(error)) throw emailInUse();
    throw error;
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
    await User.deleteOne({ _id: teacher._id, status: 'invited' });
    throw error;
  }
}
