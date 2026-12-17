import { trusted, type Types } from 'mongoose';
import { Invitation } from '../auth/invitation.model.js';
import { revokeAllSessions } from '../auth/session.service.js';
import { emailFitsRole, User, type Locale, type Role } from './model.js';

/** Lo que hace falta para deshacer la reapertura si al final no se puede invitar. */
export interface RetiredSnapshot {
  _id: Types.ObjectId;
  role: Role;
  name: string;
  locale: Locale;
}

/**
 * Reabre una cuenta retirada (desactivada) como cuenta invitada con el rol que se pide, para
 * que su correo se pueda volver a usar: por ejemplo, el alumno que mantuvo la aplicación como
 * administración provisional y la cedió vuelve a su curso como alumno.
 *
 * Se conserva el mismo identificador, así que se mantiene la autoría de lo que hizo. Se
 * borra todo lo que daba acceso o permisos: contraseña, verificación en dos pasos, enlace
 * iCal, jefatura y Legado; se cierran sus sesiones y se anulan los enlaces de invitación que
 * quedaran. Para volver a entrar tiene que activar la cuenta con la nueva invitación.
 *
 * Devuelve la cuenta ya invitada, o `null` si no estaba desactivada (otra petición se
 * adelantó) o si el correo no es del dominio de ese rol.
 */
export async function reopenRetiredAccount(
  retired: { _id: Types.ObjectId; email: string },
  role: Role,
  changes: { name?: string | undefined; locale: Locale },
  now: Date,
) {
  if (!emailFitsRole(retired.email, role)) return null;
  const user = await User.findOneAndUpdate(
    { _id: retired._id, status: 'disabled' },
    {
      $set: {
        role,
        status: 'invited',
        locale: changes.locale,
        ...(changes.name ? { name: changes.name } : {}),
      },
      $unset: {
        passwordHash: 1,
        totp: 1,
        icalTokenHash: 1,
        headOfStudies: 1,
        legacyManager: 1,
      },
    },
    { returnDocument: 'after' },
  );
  if (!user) return null;
  await Promise.all([
    revokeAllSessions(user._id),
    Invitation.updateMany(
      { userId: user._id, usedAt: null, expiresAt: trusted({ $gt: now }) },
      { $set: { expiresAt: now } },
    ),
  ]);
  return user;
}

/** Deja la cuenta como estaba antes de reabrirla (retirada), si sigue sin activar. */
export async function restoreRetiredAccount(snapshot: RetiredSnapshot): Promise<void> {
  await User.updateOne(
    { _id: snapshot._id, status: 'invited' },
    {
      $set: {
        status: 'disabled',
        role: snapshot.role,
        name: snapshot.name,
        locale: snapshot.locale,
      },
    },
  );
}
