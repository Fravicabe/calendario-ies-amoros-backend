import type { Types } from 'mongoose';
import { generateToken, hashToken } from '../../lib/crypto.js';
import { User, type Locale, type Role } from '../users/model.js';
import { Session } from './session.model.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Duración de las sesiones. Alumnado: 30 días como máximo y 7 sin actividad, para no pedir
 * la contraseña a diario en el móvil. Profesorado y administración: 12 horas y 30 minutos
 * de inactividad (ASVS nivel 2), porque pueden ver y cambiar más datos.
 */
export const SESSION_POLICY: Record<Role, { absoluteMs: number; idleMs: number }> = {
  student: { absoluteMs: 30 * DAY, idleMs: 7 * DAY },
  teacher: { absoluteMs: 12 * HOUR, idleMs: 30 * MINUTE },
  admin: { absoluteMs: 12 * HOUR, idleMs: 30 * MINUTE },
};

/** No se reescribe `lastSeenAt` en cada petición, solo si ha pasado este tiempo. */
const TOUCH_INTERVAL_MS = MINUTE;

export interface SessionDeps {
  pepper: string;
  now?: () => Date;
}

export interface AuthUser {
  id: Types.ObjectId;
  role: Role;
  name: string;
  email: string;
  locale: Locale;
  /** Profesor con permiso de jefatura de estudios (P9). */
  headOfStudies: boolean;
  /** Profesor responsable de Legado (spec 002). */
  legacyManager: boolean;
}

export interface ActiveSession {
  user: AuthUser;
  csrfToken: string;
  expiresAt: Date;
}

/** Datos del usuario que viajan con la sesión. Nunca incluye el hash de la contraseña. */
export function toAuthUser(user: {
  _id: Types.ObjectId;
  role: Role;
  name: string;
  email: string;
  locale: Locale;
  headOfStudies?: unknown;
  legacyManager?: unknown;
}): AuthUser {
  return {
    id: user._id,
    role: user.role,
    name: user.name,
    email: user.email,
    locale: user.locale,
    headOfStudies: user.role === 'teacher' && Boolean(user.headOfStudies),
    legacyManager: user.role === 'teacher' && Boolean(user.legacyManager),
  };
}

const clock = (deps: SessionDeps) => (deps.now ?? (() => new Date()))();

/** Crea una sesión y devuelve el token en claro (solo va a la cookie) y el token CSRF. */
export async function createSession(
  user: { _id: Types.ObjectId; role: Role },
  deps: SessionDeps,
): Promise<{ token: string; csrfToken: string; expiresAt: Date }> {
  const now = clock(deps);
  const token = generateToken();
  const csrfToken = generateToken();
  const expiresAt = new Date(now.getTime() + SESSION_POLICY[user.role].absoluteMs);
  await Session.create({
    tokenHash: hashToken(token, deps.pepper),
    userId: user._id,
    csrfToken,
    expiresAt,
    lastSeenAt: now,
  });
  return { token, csrfToken, expiresAt };
}

/**
 * Devuelve la sesión si es válida: no ha caducado, no lleva demasiado tiempo inactiva y su
 * usuario sigue activo. Si no lo es, la borra y devuelve `null`.
 */
export async function resolveSession(
  token: string,
  deps: SessionDeps,
): Promise<ActiveSession | null> {
  const now = clock(deps);
  const session = await Session.findOne({ tokenHash: hashToken(token, deps.pepper) });
  if (!session) return null;

  const user = await User.findById(session.userId);
  if (
    user?.status !== 'active' ||
    session.expiresAt <= now ||
    session.lastSeenAt.getTime() + SESSION_POLICY[user.role].idleMs <= now.getTime()
  ) {
    await session.deleteOne();
    return null;
  }

  if (now.getTime() - session.lastSeenAt.getTime() >= TOUCH_INTERVAL_MS) {
    session.lastSeenAt = now;
    await session.save();
  }

  return {
    user: toAuthUser(user),
    csrfToken: session.csrfToken,
    expiresAt: session.expiresAt,
  };
}

export async function revokeSession(token: string, deps: SessionDeps): Promise<void> {
  await Session.deleteOne({ tokenHash: hashToken(token, deps.pepper) });
}

/** Cierra todas las sesiones de un usuario (cambio de contraseña o de rol, baja). */
export async function revokeAllSessions(userId: Types.ObjectId): Promise<void> {
  await Session.deleteMany({ userId });
}
