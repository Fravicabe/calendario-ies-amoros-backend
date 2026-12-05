import { Types, trusted } from 'mongoose';
import { academicYearBounds } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { SchoolCalendar, SchoolCalendarVersion, type DaySource, type Scope } from './model.js';
import { OFFICIAL_CALENDARS, type OfficialCalendar } from './official/index.js';
import type {
  AddNonLectiveDayInput,
  NonLectiveDay,
  ReplaceSchoolCalendarInput,
  SchoolCalendarResponse,
} from './schemas.js';

interface StoredDay {
  _id?: Types.ObjectId;
  from: string;
  to: string;
  name?: { es: string; ca?: string | null | undefined; en?: string | null | undefined } | null;
  scope: Scope;
  source: DaySource;
  reference?: string | null | undefined;
  createdBy?: Types.ObjectId | null | undefined;
}

interface CalendarContent {
  startDate: string;
  endDate: string;
  nonLectiveDays: StoredDay[];
}

const notFound = () =>
  new AppError(
    404,
    'SCHOOL_CALENDAR_NOT_FOUND',
    'Todavía no hay calendario escolar para ese curso académico',
  );

function toDay(d: StoredDay): NonLectiveDay {
  return {
    id: d._id?.toString() ?? '',
    from: d.from,
    to: d.to,
    name: {
      es: d.name?.es ?? '',
      ...(d.name?.ca ? { ca: d.name.ca } : {}),
      ...(d.name?.en ? { en: d.name.en } : {}),
    },
    scope: d.scope,
    source: d.source,
    ...(d.reference ? { reference: d.reference } : {}),
  };
}

const byDate = (a: { from: string }, b: { from: string }) => a.from.localeCompare(b.from);

function fromOfficial(official: OfficialCalendar): CalendarContent {
  return {
    startDate: official.startDate,
    endDate: official.endDate,
    nonLectiveDays: official.nonLectiveDays.map((d) => ({ ...d, source: 'official' as const })),
  };
}

async function canUndo(academicYear: string): Promise<boolean> {
  return (
    (await SchoolCalendarVersion.exists({ academicYear: eq(academicYear), undoneAt: null })) !==
    null
  );
}

async function respond(academicYear: string): Promise<SchoolCalendarResponse> {
  const calendar = await SchoolCalendar.findOne({ academicYear: eq(academicYear) }).lean();
  if (!calendar) throw notFound();
  return {
    academicYear,
    startDate: calendar.startDate,
    endDate: calendar.endDate,
    nonLectiveDays: calendar.nonLectiveDays.map(toDay),
    canUndo: await canUndo(academicYear),
  };
}

/**
 * Calendario de un curso académico. La primera vez que se pide uno que tiene datos oficiales
 * precargados, se crea a partir de ellos; si dos peticiones lo crean a la vez, gana una.
 */
export async function getSchoolCalendar(academicYear: string): Promise<SchoolCalendarResponse> {
  const exists = await SchoolCalendar.exists({ academicYear: eq(academicYear) });
  const official = OFFICIAL_CALENDARS.get(academicYear);
  if (!exists && official) {
    try {
      await SchoolCalendar.create({ academicYear, ...fromOfficial(official) });
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
  }
  return respond(academicYear);
}

/** Guarda una copia del estado actual (o de que no había nada) y escribe el nuevo. */
async function saveWithHistory(
  academicYear: string,
  next: CalendarContent,
  changedBy: Types.ObjectId,
  now: Date,
): Promise<SchoolCalendarResponse> {
  const current = await SchoolCalendar.findOne({ academicYear: eq(academicYear) }).lean();
  await SchoolCalendarVersion.create({
    academicYear,
    previous: current
      ? {
          startDate: current.startDate,
          endDate: current.endDate,
          nonLectiveDays: current.nonLectiveDays,
        }
      : null,
    changedBy,
    at: now,
  });
  await SchoolCalendar.findOneAndUpdate(
    { academicYear: eq(academicYear) },
    {
      $set: {
        startDate: next.startDate,
        endDate: next.endDate,
        nonLectiveDays: [...next.nonLectiveDays].sort(byDate),
        updatedBy: changedBy,
      },
    },
    { upsert: true, runValidators: true },
  );
  return respond(academicYear);
}

/** Todas las fechas deben caer entre el 1 de septiembre y el 31 de agosto del año académico. */
function assertInsideYear(academicYear: string, dates: readonly string[]): void {
  const { first, last } = academicYearBounds(academicYear);
  if (dates.some((d) => d < first || d > last)) {
    throw new AppError(
      400,
      'OUT_OF_ACADEMIC_YEAR',
      `Todas las fechas deben estar entre el ${first} y el ${last}`,
    );
  }
}

/** Sustituye el calendario entero (pantalla "Calendario escolar" del panel). */
export async function replaceSchoolCalendar(
  academicYear: string,
  input: ReplaceSchoolCalendarInput,
  changedBy: Types.ObjectId,
  now: Date = new Date(),
): Promise<SchoolCalendarResponse> {
  assertInsideYear(academicYear, [
    input.startDate,
    input.endDate,
    ...input.nonLectiveDays.flatMap((d) => [d.from, d.to ?? d.from]),
  ]);
  return saveWithHistory(
    academicYear,
    {
      startDate: input.startDate,
      endDate: input.endDate,
      nonLectiveDays: input.nonLectiveDays.map((d) => ({ ...d, to: d.to ?? d.from })),
    },
    changedBy,
    now,
  );
}

/**
 * Vuelve a cargar las fechas oficiales precargadas: sustituye los días `official` y conserva
 * los que añadió la administración (`manual`) y las fechas de inicio y fin si ya existían.
 */
export async function importOfficialCalendar(
  academicYear: string,
  changedBy: Types.ObjectId,
  now: Date = new Date(),
): Promise<SchoolCalendarResponse> {
  const official = OFFICIAL_CALENDARS.get(academicYear);
  if (!official) {
    throw new AppError(
      404,
      'OFFICIAL_CALENDAR_NOT_FOUND',
      'No hay fechas oficiales precargadas para ese curso académico',
    );
  }
  const current = await SchoolCalendar.findOne({ academicYear: eq(academicYear) }).lean();
  const officialContent = fromOfficial(official);
  const next: CalendarContent = current
    ? {
        startDate: current.startDate,
        endDate: current.endDate,
        nonLectiveDays: [
          ...current.nonLectiveDays.filter((d) => d.source === 'manual'),
          ...officialContent.nonLectiveDays,
        ],
      }
    : officialContent;
  return saveWithHistory(academicYear, next, changedBy, now);
}

/**
 * Deshace el último cambio del calendario de ese curso. Se puede repetir hacia atrás.
 * Devuelve `null` si el cambio deshecho fue la creación del calendario (ya no hay ninguno).
 */
export async function undoSchoolCalendar(
  academicYear: string,
  now: Date = new Date(),
): Promise<SchoolCalendarResponse | null> {
  const last = await SchoolCalendarVersion.findOneAndUpdate(
    { academicYear: eq(academicYear), undoneAt: null },
    { $set: { undoneAt: now } },
    { sort: { at: -1, _id: -1 } },
  ).lean();
  if (!last) throw new AppError(409, 'NOTHING_TO_UNDO', 'No hay ningún cambio que deshacer');

  if (!last.previous) {
    await SchoolCalendar.deleteOne({ academicYear: eq(academicYear) });
    return null;
  }
  await SchoolCalendar.updateOne(
    { academicYear: eq(academicYear) },
    {
      $set: {
        startDate: last.previous.startDate,
        endDate: last.previous.endDate,
        nonLectiveDays: last.previous.nonLectiveDays,
      },
    },
    { upsert: true },
  );
  return respond(academicYear);
}

/** Guarda en el historial cómo estaba el calendario justo antes de un cambio atómico. */
async function recordVersion(
  academicYear: string,
  before: CalendarContent,
  changedBy: Types.ObjectId,
  now: Date,
): Promise<void> {
  await SchoolCalendarVersion.create({
    academicYear,
    previous: {
      startDate: before.startDate,
      endDate: before.endDate,
      nonLectiveDays: before.nonLectiveDays,
    },
    changedBy,
    at: now,
  });
}

const dayNotFound = () =>
  new AppError(404, 'DAY_NOT_FOUND', 'Ese día no está en el calendario escolar');

/**
 * Añade un día no lectivo suelto (`manual`), por ejemplo un día de libre disposición.
 * Lo puede hacer el profesorado o la administración; queda en el historial.
 * Es atómico (`$push`): si dos personas añaden días a la vez, se guardan los dos.
 */
export async function addNonLectiveDay(
  academicYear: string,
  input: AddNonLectiveDayInput,
  createdBy: Types.ObjectId,
  now: Date = new Date(),
): Promise<SchoolCalendarResponse> {
  const to = input.to ?? input.from;
  assertInsideYear(academicYear, [input.from, to]);
  // Si aún no existe y hay datos oficiales, se crea; si no hay nada, 404.
  await getSchoolCalendar(academicYear);
  const day = { _id: new Types.ObjectId(), ...input, to, source: 'manual', createdBy };
  const before = await SchoolCalendar.findOneAndUpdate(
    { academicYear: eq(academicYear) },
    {
      $push: { nonLectiveDays: { $each: [day], $sort: { from: 1 } } },
      $set: { updatedBy: createdBy },
    },
    { runValidators: true, returnDocument: 'before' },
  ).lean();
  if (!before) throw notFound();
  await recordVersion(academicYear, before, createdBy, now);
  return respond(academicYear);
}

/**
 * Quita un día no lectivo. Los días oficiales solo los quita la administración, para que
 * nadie borre por error unas vacaciones; los manuales, también el profesorado.
 * Es atómico (`$pull`), igual que añadir.
 */
export async function removeNonLectiveDay(
  academicYear: string,
  dayId: Types.ObjectId,
  actor: { id: Types.ObjectId; canRemoveOfficial: boolean },
  now: Date = new Date(),
): Promise<SchoolCalendarResponse> {
  const removable = actor.canRemoveOfficial ? { _id: dayId } : { _id: dayId, source: 'manual' };
  const before = await SchoolCalendar.findOneAndUpdate(
    { academicYear: eq(academicYear), nonLectiveDays: trusted({ $elemMatch: removable }) },
    { $pull: { nonLectiveDays: { _id: dayId } }, $set: { updatedBy: actor.id } },
    { returnDocument: 'before' },
  ).lean();
  if (!before) {
    const exists = await SchoolCalendar.exists({
      academicYear: eq(academicYear),
      'nonLectiveDays._id': dayId,
    });
    if (!exists) throw dayNotFound();
    throw new AppError(
      403,
      'OFFICIAL_DAY',
      'Los días oficiales solo los puede quitar la administración',
    );
  }
  await recordVersion(academicYear, before, actor.id, now);
  return respond(academicYear);
}

export interface LectiveCalendarDays {
  startDate: string;
  endDate: string;
  nonLectiveDays: { from: string; to: string; name: string }[];
}

/**
 * Lo necesario para saber qué días hay clase en un curso académico, o `null` si no hay
 * calendario (entonces solo cuentan los fines de semana). La primera vez que se pide un
 * curso con datos oficiales, se crea a partir de ellos.
 */
export async function lectiveCalendarFor(
  academicYear: string,
): Promise<LectiveCalendarDays | null> {
  const read = () =>
    SchoolCalendar.findOne(
      { academicYear: eq(academicYear) },
      { startDate: 1, endDate: 1, nonLectiveDays: 1 },
    ).lean();
  let calendar = await read();
  if (!calendar && OFFICIAL_CALENDARS.has(academicYear)) {
    await getSchoolCalendar(academicYear);
    calendar = await read();
  }
  if (!calendar) return null;
  return {
    startDate: calendar.startDate,
    endDate: calendar.endDate,
    nonLectiveDays: calendar.nonLectiveDays.map((d) => ({
      from: d.from,
      to: d.to,
      name: d.name?.es ?? '',
    })),
  };
}
