import type { Types } from 'mongoose';
import { academicYearBounds } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { SchoolCalendar, SchoolCalendarVersion, type DaySource, type Scope } from './model.js';
import { OFFICIAL_CALENDARS, type OfficialCalendar } from './official/index.js';
import type {
  NonLectiveDay,
  ReplaceSchoolCalendarInput,
  SchoolCalendarResponse,
} from './schemas.js';

interface StoredDay {
  from: string;
  to: string;
  name?: { es: string; ca?: string | null | undefined; en?: string | null | undefined } | null;
  scope: Scope;
  source: DaySource;
  reference?: string | null | undefined;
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
function assertInsideYear(academicYear: string, input: ReplaceSchoolCalendarInput): void {
  const { first, last } = academicYearBounds(academicYear);
  const dates = [
    input.startDate,
    input.endDate,
    ...input.nonLectiveDays.flatMap((d) => [d.from, d.to ?? d.from]),
  ];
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
  assertInsideYear(academicYear, input);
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
