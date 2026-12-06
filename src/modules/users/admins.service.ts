import { trusted, type Types } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { Invitation } from '../auth/invitation.model.js';
import { revokeAllSessions } from '../auth/session.service.js';
import { User, type Locale, type UserStatus } from './model.js';
import { toTeacherResponse, type TeacherResponse } from './teachers.service.js';

interface AdminDoc {
  _id: Types.ObjectId;
  name: string;
  email: string;
  status: UserStatus;
  locale: Locale;
}

/** Cuentas de administración que no están retiradas (activas e invitadas). */
export async function listAdmins(query: {
  cursor?: string | undefined;
  limit: number;
}): Promise<Page<TeacherResponse>> {
  const docs = await User.find({
    role: 'admin',
    status: trusted({ $ne: 'disabled' }),
    ...afterCursor(query.cursor),
  })
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean<AdminDoc[]>();
  return toPage(docs, query.limit, toTeacherResponse);
}

const lastAdmin = () =>
  new AppError(
    409,
    'LAST_ADMIN',
    'Es la última cuenta de administración activa: invita antes a otra persona y espera a que active su cuenta',
  );

/**
 * Retira una cuenta de administración (también la propia, para cederla). Una invitación
 * sin aceptar se borra y deja libre el correo; una cuenta activa se desactiva, cierra sus
 * sesiones y conserva su autoría. Nunca deja la aplicación sin administración activa.
 */
export async function removeAdmin(id: Types.ObjectId): Promise<void> {
  const admin = await User.findOne({
    _id: id,
    role: 'admin',
    status: trusted({ $ne: 'disabled' }),
  });
  if (!admin) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');

  if (admin.status === 'invited') {
    await Invitation.deleteMany({ userId: admin._id });
    await User.deleteOne({ _id: admin._id, status: 'invited' });
    return;
  }

  const others = await User.countDocuments({
    role: 'admin',
    status: 'active',
    _id: trusted({ $ne: admin._id }),
  });
  if (others === 0) throw lastAdmin();

  await User.updateOne({ _id: admin._id, status: 'active' }, { $set: { status: 'disabled' } });
  // Dos retiradas a la vez podrían dejar a cero las cuentas activas: si pasa, se deshace.
  if (!(await User.exists({ role: 'admin', status: 'active' }))) {
    await User.updateOne({ _id: admin._id }, { $set: { status: 'active' } });
    throw lastAdmin();
  }
  await revokeAllSessions(admin._id);
}
