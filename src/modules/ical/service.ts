import { trusted, Types } from 'mongoose';
import { loadActor } from '../../authz/index.js';
import { generateLinkToken, hashToken, LINK_TOKEN_PATTERN } from '../../lib/crypto.js';
import { addDays } from '../../lib/dates.js';
import { Course } from '../courses/model.js';
import { findVisibleEntries, type StoredEntry } from '../entries/service.js';
import { Subject } from '../subjects/model.js';
import { User, type Locale } from '../users/model.js';
import { buildCalendar, type IcsEvent } from './ics.js';

/** Ventana del feed: lo reciente y el curso que viene. */
const PAST_DAYS = 60;
const FUTURE_DAYS = 365;

const LABELS: Record<Locale, { name: string; types: Record<string, string> }> = {
  es: {
    name: 'Calendario IES Hermanos Amorós',
    types: { exam: 'Examen', assignment: 'Entrega', event: 'Evento', group_note: 'Nota del grupo' },
  },
  'ca-valencia': {
    name: 'Calendari IES Hermanos Amorós',
    types: {
      exam: 'Examen',
      assignment: 'Lliurament',
      event: 'Esdeveniment',
      group_note: 'Nota del grup',
    },
  },
  en: {
    name: 'IES Hermanos Amorós calendar',
    types: { exam: 'Exam', assignment: 'Assignment', event: 'Event', group_note: 'Group note' },
  },
};

/**
 * Crea un enlace secreto nuevo. Solo se guarda su hash (con el pepper del servidor), así
 * que el anterior deja de funcionar y el token no se puede volver a mostrar.
 */
export async function createIcalToken(userId: string, pepper: string): Promise<string> {
  const token = generateLinkToken();
  await User.updateOne(
    { _id: new Types.ObjectId(userId) },
    { $set: { icalTokenHash: hashToken(token, pepper) } },
  );
  return token;
}

export async function revokeIcalToken(userId: string): Promise<void> {
  await User.updateOne({ _id: new Types.ObjectId(userId) }, { $unset: { icalTokenHash: 1 } });
}

export async function hasIcalToken(userId: string): Promise<boolean> {
  const user = await User.findById(new Types.ObjectId(userId)).select('+icalTokenHash').lean();
  return typeof user?.icalTokenHash === 'string';
}

/**
 * Calendario del dueño del enlace, o `null` si el enlace no existe, se revocó o la cuenta
 * no está activa. Por seguridad, si alguien obtiene el enlace solo verá lo que ve todo el
 * curso: sin notas personales, ni notas "solo profesorado", ni notas ocultas.
 */
export async function buildFeed(
  token: string,
  pepper: string,
  today: string,
): Promise<string | null> {
  if (!LINK_TOKEN_PATTERN.test(token)) return null;
  const user = await User.findOne(
    { icalTokenHash: hashToken(token, pepper), status: 'active' },
    { role: 1, locale: 1 },
  ).lean();
  if (!user) return null;

  // Sin el permiso de jefatura: el enlace puede filtrarse, así que solo lleva sus propios cursos.
  const actor = await loadActor({ id: user._id, role: user.role });
  const entries = (
    await findVisibleEntries(actor, {
      from: addDays(today, -PAST_DAYS),
      to: addDays(today, FUTURE_DAYS),
      includePersonal: false,
    })
  ).filter((e) => e.visibility === 'course' && !e.hidden);

  const labels = LABELS[user.locale];
  const names = await namesFor(entries);
  // Quien ve varios cursos (profesorado) necesita saber de cuál es cada entrada.
  const manyCourses = new Set(entries.map((e) => e.courseId?.toString())).size > 1;
  const events: IcsEvent[] = entries.map((e) => {
    const course = manyCourses ? names.get(e.courseId?.toString() ?? '') : undefined;
    const subject = names.get(e.subjectId?.toString() ?? '');
    const context = [course, subject].filter(Boolean).join(' · ');
    const type = labels.types[e.type] ?? e.type;
    return {
      uid: `${e._id.toString()}@calendario-ies-amoros`,
      updatedAt: e.updatedAt,
      date: e.date,
      endDate: e.endDate,
      time: e.time ?? undefined,
      summary: context ? `${type} · ${context}: ${e.title}` : `${type}: ${e.title}`,
      description: e.description ?? undefined,
      url: e.link ?? undefined,
      category: type,
    };
  });
  return buildCalendar(labels.name, events);
}

/** Nombres de los cursos y asignaturas de las entradas, por id. */
async function namesFor(entries: readonly StoredEntry[]): Promise<Map<string, string>> {
  const ids = (key: 'courseId' | 'subjectId') => [
    ...new Map(entries.flatMap((e) => (e[key] ? [[e[key].toString(), e[key]]] : []))).values(),
  ];
  const [courses, subjects] = await Promise.all([
    Course.find({ _id: trusted({ $in: ids('courseId') }) }, { name: 1 }).lean(),
    Subject.find({ _id: trusted({ $in: ids('subjectId') }) }, { name: 1 }).lean(),
  ]);
  return new Map([...courses, ...subjects].map((d) => [d._id.toString(), d.name]));
}
