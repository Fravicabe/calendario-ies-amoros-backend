import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Entry, EntryChange } from '../entries/model.js';
import { SchoolCalendar, SchoolCalendarVersion } from '../school-calendar/model.js';
import { Settings } from '../settings/model.js';
import { SettingsChange } from '../settings/history.model.js';
import { Subject } from '../subjects/model.js';
import { User } from '../users/model.js';
import type { BackupStore } from './store.js';

const gzipAsync = promisify(gzip);

export const BACKUP_PREFIX = 'backups/calendario-';
/** Cuántas copias se conservan: un mes de copias semanales. */
export const BACKUPS_TO_KEEP = 4;

export const FORMAT_VERSION = 1;

interface Source {
  name: string;
  /** Todos los documentos de la colección, sin los campos `select: false` (secretos). */
  read: () => Promise<unknown[]>;
}

/**
 * Qué se copia: los datos del centro. Nunca contraseñas, enlaces iCal, invitaciones, sesiones
 * ni contadores de límite: no se pueden restaurar con sentido y son secretos o temporales.
 */
const SOURCES: Source[] = [
  { name: 'users', read: () => User.find().sort({ _id: 1 }).lean() },
  { name: 'courses', read: () => Course.find().sort({ _id: 1 }).lean() },
  { name: 'subjects', read: () => Subject.find().sort({ _id: 1 }).lean() },
  { name: 'enrollments', read: () => Enrollment.find().sort({ _id: 1 }).lean() },
  { name: 'entries', read: () => Entry.find().sort({ _id: 1 }).lean() },
  { name: 'entryHistory', read: () => EntryChange.find().sort({ _id: 1 }).lean() },
  { name: 'settings', read: () => Settings.find().lean() },
  { name: 'settingsHistory', read: () => SettingsChange.find().sort({ _id: 1 }).lean() },
  { name: 'schoolCalendars', read: () => SchoolCalendar.find().sort({ _id: 1 }).lean() },
  {
    name: 'schoolCalendarHistory',
    read: () => SchoolCalendarVersion.find().sort({ _id: 1 }).lean(),
  },
];

const SECRET_FIELDS = new Set(['passwordHash', 'icalTokenHash']);

/** Red de seguridad por si algún campo secreto dejara de ser `select: false`. */
function withoutSecrets(doc: unknown): unknown {
  if (typeof doc !== 'object' || doc === null) return doc;
  return Object.fromEntries(Object.entries(doc).filter(([key]) => !SECRET_FIELDS.has(key)));
}

export interface BackupReport {
  pathname: string;
  bytes: number;
  /** Documentos copiados por colección (sin datos personales). */
  counts: Record<string, number>;
  deleted: number;
}

const dayOf = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Exporta los datos a un JSON comprimido, lo guarda y borra las copias más antiguas.
 * Las fechas y los ObjectId quedan como texto (`JSON.stringify`).
 */
export async function createBackup(
  store: BackupStore,
  now: Date = new Date(),
): Promise<BackupReport> {
  const collections: Record<string, unknown[]> = {};
  for (const source of SOURCES) {
    collections[source.name] = (await source.read()).map(withoutSecrets);
  }
  const counts = Object.fromEntries(Object.entries(collections).map(([k, v]) => [k, v.length]));

  const json = JSON.stringify({
    formatVersion: FORMAT_VERSION,
    createdAt: now.toISOString(),
    collections,
  });
  const body = await gzipAsync(json);
  const pathname = `${BACKUP_PREFIX}${dayOf(now)}.json.gz`;
  await store.put(pathname, body);

  // Los nombres llevan la fecha, así que ordenar por nombre es ordenar por antigüedad.
  const all = (await store.list(BACKUP_PREFIX)).map((b) => b.pathname).sort();
  const old = all.filter((p) => p !== pathname).slice(0, Math.max(0, all.length - BACKUPS_TO_KEEP));
  await store.delete(old);

  return { pathname, bytes: body.length, counts, deleted: old.length };
}
