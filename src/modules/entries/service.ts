import { Types, trusted } from 'mongoose';
import { authorize, can, type Actor, type EntryRef, type NewEntry } from '../../authz/index.js';
import {
  academicYearBounds,
  academicYearOf,
  daysBetween,
  nearbyYearsBounds,
} from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { eq } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Subject } from '../subjects/model.js';
import { User } from '../users/model.js';
import { lectiveCalendarFor } from '../school-calendar/service.js';
import { nonLectiveWarning, overloadsFor } from '../workload/service.js';
import { EntryDone } from './done-model.js';
import {
  Entry,
  EntryChange,
  GRADED_TYPES,
  RETYPABLE_TYPES,
  TRACKED_FIELDS,
  type EntryFields,
  type HistoryAction,
  type TrackedField,
} from './model.js';
import {
  MAX_ENTRY_DAYS,
  MAX_RANGE_DAYS,
  MAX_SEARCH_RESULTS,
  type CalendarQuery,
  type CreateEntryInput,
  type SearchQuery,
  type EntryResponse,
  type UpdateEntryInput,
} from './schemas.js';

export type StoredEntry = EntryFields & { _id: Types.ObjectId };
type Visibility = EntryFields['visibility'];

/** Mismo error si no existe o si no tiene acceso: no se revela qué entradas hay. */
const notFound = () => new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');

const str = (id: Types.ObjectId | null | undefined) => (id ? id.toString() : undefined);

function toRef(e: StoredEntry): EntryRef {
  return {
    type: e.type,
    courseId: str(e.courseId),
    subjectId: str(e.subjectId),
    visibility: e.visibility,
    authorId: e.authorId.toString(),
    hidden: e.hidden,
    deleted: e.deletedAt !== null && e.deletedAt !== undefined,
  };
}

function toResponse(e: StoredEntry, actor: Actor, done = false): EntryResponse {
  return {
    id: e._id.toString(),
    type: e.type,
    title: e.title,
    ...(e.description ? { description: e.description } : {}),
    date: e.date,
    endDate: e.endDate,
    ...(e.time ? { time: e.time } : {}),
    ...(e.link ? { link: e.link } : {}),
    ...(e.courseId ? { courseId: e.courseId.toString() } : {}),
    ...(e.subjectId ? { subjectId: e.subjectId.toString() } : {}),
    authorId: e.authorId.toString(),
    visibility: e.visibility,
    hidden: e.hidden,
    canEdit: can(actor, { action: 'entry:update', entry: toRef(e) }),
    canHide: can(actor, { action: 'entry:hide', entry: toRef(e) }),
    // Las marcas de «hecha» solo cuentan en entregas (y vuelven si se corrige el tipo).
    done: done && e.type === 'assignment',
  };
}

/**
 * Fechas sensatas para cualquier entrada: dura como mucho `MAX_ENTRY_DAYS` y, si no va
 * ligada a un curso (notas personales), cae cerca de hoy (`nearbyYearsBounds`). Las de un
 * curso ya se limitan a su año académico en `assertCourseContext`.
 */
function assertSensibleDates(
  entry: { courseId?: string | undefined },
  date: string,
  endDate: string,
  now: Date,
): void {
  if (daysBetween(date, endDate) + 1 > MAX_ENTRY_DAYS) {
    throw new AppError(
      400,
      'ENTRY_TOO_LONG',
      `Una entrada dura como mucho ${String(MAX_ENTRY_DAYS)} días`,
    );
  }
  if (entry.courseId !== undefined) return;
  const { first, last } = nearbyYearsBounds(now);
  if (date < first || endDate > last) {
    throw new AppError(400, 'OUT_OF_RANGE', `Las fechas deben estar entre ${first} y ${last}`);
  }
}

/**
 * Reglas de forma de cada tipo (modelo de datos). Son errores de datos (400), no de
 * permisos: quién puede crear qué lo decide `authorize` después.
 */
function assertShape(entry: NewEntry): void {
  const invalid = () => new AppError(400, 'VALIDATION_ERROR', 'Datos no válidos');
  if (entry.type === 'personal_note') {
    if (entry.courseId !== undefined || entry.subjectId !== undefined) throw invalid();
    if (entry.visibility !== 'private') throw invalid();
    return;
  }
  if (entry.courseId === undefined) throw invalid();
  if (entry.visibility === 'private') throw invalid();
  if (entry.visibility === 'teachers' && entry.type !== 'group_note') throw invalid();
  if ((GRADED_TYPES as readonly string[]).includes(entry.type) && entry.subjectId === undefined) {
    throw invalid();
  }
}

/**
 * Comprobaciones que dependen del curso: que no esté archivado, que las fechas caigan en su
 * año académico y que la asignatura se imparta en él.
 */
async function assertCourseContext(
  courseId: string,
  subjectId: string | undefined,
  dates: readonly string[],
): Promise<{ academicYear: string }> {
  const course = await Course.findById(new Types.ObjectId(courseId), {
    academicYear: 1,
    archived: 1,
  }).lean();
  if (!course) throw notFound();
  if (course.archived) {
    throw new AppError(409, 'COURSE_ARCHIVED', 'El curso está archivado y no admite cambios');
  }
  const { first, last } = academicYearBounds(course.academicYear);
  if (dates.some((d) => d < first || d > last)) {
    throw new AppError(
      400,
      'OUT_OF_ACADEMIC_YEAR',
      `Las fechas deben estar entre ${first} y ${last}`,
    );
  }
  if (subjectId !== undefined) {
    const taught = await Subject.exists({
      _id: new Types.ObjectId(subjectId),
      courseIds: new Types.ObjectId(courseId),
    });
    if (!taught) {
      throw new AppError(400, 'INVALID_SUBJECT', 'La asignatura no se imparte en este curso');
    }
  }
  return { academicYear: course.academicYear };
}

/**
 * Avisos antes de guardar un examen o una entrega (P3, P8): día sin clase (solo exámenes:
 * entregar en fin de semana o en festivo es normal) y límites de carga. Se saltan
 * reenviando la petición con `confirmNonLective` o `confirmOverload`.
 * Primero el día no lectivo: en un festivo la carga no cuenta.
 */
async function assertNoWarnings(params: {
  type: StoredEntry['type'];
  courseId: string;
  academicYear: string;
  date: string;
  confirmOverload: boolean | undefined;
  confirmNonLective: boolean | undefined;
  excludeId?: Types.ObjectId;
}): Promise<void> {
  const { type } = params;
  if (type !== 'exam' && type !== 'assignment') return;
  const calendar = await lectiveCalendarFor(params.academicYear);
  if (type === 'exam' && !params.confirmNonLective) {
    const warning = nonLectiveWarning(calendar, params.date);
    if (warning) {
      throw new AppError(
        409,
        'NON_LECTIVE_DAY',
        'Ese día no hay clase. Confirma si quieres guardarlo igualmente',
        {},
        warning,
      );
    }
  }
  if (!params.confirmOverload) {
    const overloads = await overloadsFor({
      courseId: new Types.ObjectId(params.courseId),
      calendar,
      type,
      date: params.date,
      ...(params.excludeId ? { excludeId: params.excludeId } : {}),
    });
    if (overloads.length > 0) {
      throw new AppError(
        409,
        'WORKLOAD_LIMIT_EXCEEDED',
        'El curso supera el límite de carga. Confirma si quieres guardarlo igualmente',
        {},
        { overloads },
      );
    }
  }
}

/** Texto vacío o `null`: el campo se quita. */
const emptyToUndefined = (v: string | null) => (v === null || v === '' ? undefined : v);

type Tracked = Partial<Record<TrackedField, string | null | undefined>>;

function diff(before: Tracked, after: Tracked) {
  return TRACKED_FIELDS.flatMap((field) => {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    return from === to ? [] : [{ field, from, to }];
  });
}

/** Las notas personales no van al historial: su contenido solo lo guarda la propia nota. */
async function record(
  entry: Pick<StoredEntry, '_id' | 'type'>,
  actorId: string,
  action: HistoryAction,
  changes: ReturnType<typeof diff>,
  at: Date,
): Promise<void> {
  if (entry.type === 'personal_note') return;
  await EntryChange.create({ entryId: entry._id, actorId, action, changes, at });
}

/** Crea una entrada. Responde 404 si no puede crearla en ese curso o asignatura. */
export async function createEntry(
  actor: Actor,
  input: CreateEntryInput,
  now: Date = new Date(),
): Promise<EntryResponse> {
  const visibility: Visibility =
    input.visibility ?? (input.type === 'personal_note' ? 'private' : 'course');
  const ref: NewEntry = {
    type: input.type,
    courseId: input.courseId?.toLowerCase(),
    subjectId: input.subjectId?.toLowerCase(),
    visibility,
  };
  assertShape(ref);
  authorize(actor, { action: 'entry:create', entry: ref });
  const endDate = input.endDate ?? input.date;
  assertSensibleDates(ref, input.date, endDate, now);
  if (ref.courseId !== undefined) {
    const { academicYear } = await assertCourseContext(ref.courseId, ref.subjectId, [
      input.date,
      endDate,
    ]);
    await assertNoWarnings({
      type: input.type,
      courseId: ref.courseId,
      academicYear,
      date: input.date,
      confirmOverload: input.confirmOverload,
      confirmNonLective: input.confirmNonLective,
    });
  }

  const created = await Entry.create({
    type: input.type,
    title: input.title,
    ...(input.description ? { description: input.description } : {}),
    date: input.date,
    endDate,
    ...(input.time ? { time: input.time } : {}),
    ...(input.link ? { link: input.link } : {}),
    ...(ref.courseId ? { courseId: new Types.ObjectId(ref.courseId) } : {}),
    ...(ref.subjectId ? { subjectId: new Types.ObjectId(ref.subjectId) } : {}),
    authorId: new Types.ObjectId(actor.id),
    visibility,
  });
  const entry = created.toObject() as StoredEntry;
  await record(entry, actor.id, 'create', diff({}, entry), now);
  return toResponse(entry, actor);
}

/** Ids (en texto) de las entradas, de entre las dadas, que esta persona marcó como hechas. */
async function doneIdsOf(
  userId: string,
  entryIds: readonly Types.ObjectId[],
): Promise<Set<string>> {
  if (entryIds.length === 0) return new Set();
  const marks = await EntryDone.find(
    { userId: new Types.ObjectId(userId), entryId: trusted({ $in: entryIds }) },
    { entryId: 1 },
  ).lean();
  return new Set(marks.map((m) => m.entryId.toString()));
}

/** Respuesta de una sola entrada con su marca de «hecha» para quien pregunta. */
async function respond(entry: StoredEntry, actor: Actor): Promise<EntryResponse> {
  return toResponse(
    entry,
    actor,
    (await doneIdsOf(actor.id, [entry._id])).has(entry._id.toString()),
  );
}

async function findLive(id: Types.ObjectId): Promise<StoredEntry> {
  const entry = await Entry.findOne({ _id: id, deletedAt: null }).lean();
  if (!entry) throw notFound();
  return entry;
}

/**
 * Edita una entrada propia. Si otra petición la cambió a la vez, 409 `ENTRY_CHANGED` en
 * lugar de pisar el cambio. El tipo, el curso y la asignatura no cambian.
 */
export async function updateEntry(
  actor: Actor,
  id: Types.ObjectId,
  input: UpdateEntryInput,
  now: Date = new Date(),
): Promise<EntryResponse> {
  const entry = await findLive(id);
  const ref = toRef(entry);
  authorize(actor, { action: 'entry:update', entry: ref });

  const date = input.date ?? entry.date;
  // Una entrada de un solo día sigue siéndolo al moverla; si tenía varios días, se mantiene
  // su final salvo que se cambie o se quite (`null`).
  const singleDay = entry.endDate === entry.date;
  const endDate =
    input.endDate === null
      ? date
      : (input.endDate ?? (singleDay && input.date !== undefined ? date : entry.endDate));
  if (endDate < date) throw new AppError(400, 'VALIDATION_ERROR', 'Datos no válidos');
  // Solo si cambian las fechas: una entrada antigua se puede seguir retocando.
  if (date !== entry.date || endDate !== entry.endDate) {
    assertSensibleDates(ref, date, endDate, now);
  }
  const type = input.type ?? entry.type;
  const retyped = type !== entry.type;
  if (retyped && !(RETYPABLE_TYPES as readonly string[]).includes(entry.type)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Datos no válidos');
  }
  const visibility = input.visibility ?? entry.visibility;
  assertShape({ ...ref, type, visibility });
  // Con el tipo nuevo tiene que poder seguir editándola: un delegado no la convierte en
  // evento, ni un profesor convierte en evento el examen que publicó el delegado.
  if (retyped) authorize(actor, { action: 'entry:update', entry: { ...ref, type } });
  if (visibility !== entry.visibility) {
    authorize(actor, { action: 'entry:create', entry: { ...ref, type, visibility } });
  }
  if (ref.courseId !== undefined) {
    const { academicYear } = await assertCourseContext(ref.courseId, undefined, [date, endDate]);
    // Solo al mover de fecha o cambiar el tipo: editar el título de un examen ya guardado no
    // vuelve a avisar, pero convertir una entrega en examen cuenta para el límite de exámenes.
    if (date !== entry.date || retyped) {
      await assertNoWarnings({
        type,
        courseId: ref.courseId,
        academicYear,
        date,
        confirmOverload: input.confirmOverload,
        confirmNonLective: input.confirmNonLective,
        excludeId: entry._id,
      });
    }
  }

  const next: Tracked = {
    type,
    title: input.title ?? entry.title,
    description:
      input.description === undefined ? entry.description : emptyToUndefined(input.description),
    date,
    endDate,
    time: input.time === undefined ? entry.time : (input.time ?? undefined),
    link: input.link === undefined ? entry.link : emptyToUndefined(input.link),
    visibility,
  };
  const changes = diff(entry, next);
  if (changes.length === 0) return respond(entry, actor);

  const $set: Record<string, string> = {};
  const $unset: Record<string, 1> = {};
  for (const { field, to } of changes) {
    if (to === null) $unset[field] = 1;
    else $set[field] = to;
  }
  const updated = await Entry.findOneAndUpdate(
    { _id: id, deletedAt: null, updatedAt: entry.updatedAt },
    { $set, ...(Object.keys($unset).length > 0 ? { $unset } : {}) },
    { returnDocument: 'after', runValidators: true },
  ).lean();
  if (!updated) {
    throw new AppError(409, 'ENTRY_CHANGED', 'Otra persona ha cambiado esta entrada. Recarga');
  }
  await record(updated, actor.id, 'update', changes, now);
  return respond(updated, actor);
}

/**
 * Oculta o vuelve a mostrar una nota del grupo (P6). Solo el profesorado del curso; queda
 * en el historial. Una nota oculta la siguen viendo el profesorado y quien la escribió.
 */
export async function setHidden(
  actor: Actor,
  id: Types.ObjectId,
  hidden: boolean,
  now: Date = new Date(),
): Promise<EntryResponse> {
  const entry = await findLive(id);
  authorize(actor, { action: 'entry:hide', entry: toRef(entry) });
  if (entry.hidden === hidden) return respond(entry, actor);
  const updated = await Entry.findOneAndUpdate(
    { _id: id, deletedAt: null, hidden: !hidden },
    { $set: { hidden } },
    { returnDocument: 'after' },
  ).lean();
  // Otra persona hizo lo mismo a la vez: ya está como se pedía.
  if (!updated) return respond(await findLive(id), actor);
  await record(updated, actor.id, hidden ? 'hide' : 'unhide', [], now);
  return respond(updated, actor);
}

/**
 * «Entrega hecha»: marca privada de quien la pone, sin tocar la entrada ni su historial.
 * Solo para entregas que la persona puede ver. Repetir la petición no cambia nada.
 */
export async function setDone(
  actor: Actor,
  id: Types.ObjectId,
  done: boolean,
  now: Date = new Date(),
): Promise<EntryResponse> {
  const entry = await findLive(id);
  authorize(actor, { action: 'entry:read', entry: toRef(entry) });
  if (entry.type !== 'assignment') {
    throw new AppError(400, 'VALIDATION_ERROR', 'Solo las entregas se marcan como hechas');
  }
  const userId = new Types.ObjectId(actor.id);
  if (done) {
    try {
      await EntryDone.updateOne(
        { userId, entryId: id },
        { $setOnInsert: { doneAt: now } },
        { upsert: true },
      );
    } catch (error) {
      // Dos peticiones a la vez: la otra ya la marcó, que es lo que se pedía.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
  } else {
    await EntryDone.deleteOne({ userId, entryId: id });
  }
  return toResponse(entry, actor, done);
}

/** Borrado lógico: desaparece del calendario, pero su historial se conserva. */
export async function deleteEntry(
  actor: Actor,
  id: Types.ObjectId,
  now: Date = new Date(),
): Promise<void> {
  const entry = await findLive(id);
  authorize(actor, { action: 'entry:delete', entry: toRef(entry) });
  const result = await Entry.updateOne({ _id: id, deletedAt: null }, { deletedAt: now });
  if (result.modifiedCount === 0) throw notFound();
  await record(entry, actor.id, 'delete', [], now);
}

/**
 * Entradas visibles para el usuario en un rango de fechas (como mucho `MAX_RANGE_DAYS`).
 * - Profesorado del curso: todo lo del curso, también notas ocultas o "solo profesorado".
 * - Alumnado: lo de su curso y sus asignaturas; de las notas ocultas o "solo profesorado",
 *   solo las que escribió.
 * - Sin indicar curso, además, sus notas personales.
 */
export async function getCalendar(
  actor: Actor,
  query: CalendarQuery,
): Promise<{
  from: string;
  to: string;
  items: EntryResponse[];
  subjects: { id: string; name: string; color: number }[];
}> {
  const { from, to } = query;
  if (daysBetween(from, to) + 1 > MAX_RANGE_DAYS) {
    throw new AppError(
      400,
      'RANGE_TOO_LARGE',
      `Se pueden pedir como mucho ${String(MAX_RANGE_DAYS)} días`,
    );
  }
  const entries = await findVisibleEntries(actor, {
    ...query,
    // Las notas personales no tienen curso: solo salen sin filtrar por curso.
    includePersonal: query.courseId === undefined,
  });
  return { from, to, ...(await withSubjectNames(entries, actor)) };
}

/** Colores distintos que el frontend reparte entre las asignaturas de un curso. */
export const SUBJECT_COLORS = 12;

/**
 * Color estable de cada asignatura (0-11): su posición, por orden de creación, entre las
 * asignaturas de su primer curso. Así no cambia de un mes a otro ni entre vistas, y dentro de
 * un curso no se repite hasta pasar de 12 asignaturas.
 */
async function subjectColors(
  subjects: readonly { _id: Types.ObjectId; courseIds: Types.ObjectId[] }[],
): Promise<Map<string, number>> {
  const colors = new Map<string, number>();
  const firstCourses = [
    ...new Map(
      subjects.flatMap((s) =>
        s.courseIds[0] ? [[s.courseIds[0].toString(), s.courseIds[0]]] : [],
      ),
    ).values(),
  ];
  if (firstCourses.length === 0) return colors;
  const siblings = await Subject.find(
    { courseIds: trusted({ $in: firstCourses }) },
    { courseIds: 1 },
  )
    .sort({ _id: 1 })
    .lean();
  for (const subject of subjects) {
    const course = subject.courseIds[0]?.toString();
    if (!course) continue;
    const index = siblings
      .filter((s) => s.courseIds.some((c) => c.toString() === course))
      .findIndex((s) => s._id.equals(subject._id));
    if (index >= 0) colors.set(subject._id.toString(), index % SUBJECT_COLORS);
  }
  return colors;
}

/** Entradas para la respuesta, con los nombres de sus asignaturas. */
async function withSubjectNames(
  entries: readonly StoredEntry[],
  actor: Actor,
): Promise<{ items: EntryResponse[]; subjects: { id: string; name: string; color: number }[] }> {
  const subjectIds = [
    ...new Map(
      entries.flatMap((e) => (e.subjectId ? [[e.subjectId.toString(), e.subjectId]] : [])),
    ).values(),
  ];
  const subjects =
    subjectIds.length === 0
      ? []
      : await Subject.find({ _id: trusted({ $in: subjectIds }) }, { name: 1, courseIds: 1 })
          .sort({ name: 1 })
          .lean();
  const colors = await subjectColors(subjects);
  const done = await doneIdsOf(
    actor.id,
    entries.map((e) => e._id),
  );
  return {
    items: entries.map((e) => toResponse(e, actor, done.has(e._id.toString()))),
    subjects: subjects.map((s) => ({
      id: s._id.toString(),
      name: s.name,
      color: colors.get(s._id.toString()) ?? 0,
    })),
  };
}

// Vocales y letras con tilde o diéresis en castellano y valenciano.
const ACCENTS: Record<string, string> = {
  a: '[aáàä]',
  e: '[eéèë]',
  i: '[iíìï]',
  o: '[oóòö]',
  u: '[uúùü]',
  n: '[nñ]',
  c: '[cç]',
};

/**
 * Patrón que busca el texto tal cual (sin interpretar símbolos de expresiones regulares),
 * sin distinguir mayúsculas ni tildes: «examen» encuentra «Exámen» y «EXAMEN». Solo usa
 * clases de caracteres, así que no puede tardar de más (ReDoS).
 */
export function accentInsensitivePattern(text: string): string {
  return Array.from(text.toLowerCase().normalize('NFC'))
    .map((char) => {
      const base = char.normalize('NFD').replace(/\p{Diacritic}/gu, '');
      return ACCENTS[base] ?? char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('');
}

/**
 * Busca por título entre las entradas que el usuario puede ver en el curso académico de
 * hoy. Devuelve como mucho `MAX_SEARCH_RESULTS`, por fecha.
 */
export async function searchEntries(
  actor: Actor,
  query: SearchQuery,
  now: Date = new Date(),
): Promise<{ items: EntryResponse[]; subjects: { id: string; name: string; color: number }[] }> {
  const { first, last } = academicYearBounds(academicYearOf(now));
  const entries = await findVisibleEntries(actor, {
    from: first,
    to: last,
    courseId: query.courseId,
    includePersonal: query.courseId === undefined,
    titlePattern: accentInsensitivePattern(query.q),
    limit: MAX_SEARCH_RESULTS,
  });
  return withSubjectNames(entries, actor);
}

/**
 * Entradas sin borrar que el usuario puede ver en un rango, sin límite de días. La usan el
 * calendario y el feed iCal. `courseId` se autoriza aquí (404 si no es de sus cursos).
 */
export async function findVisibleEntries(
  actor: Actor,
  query: Omit<CalendarQuery, 'courseId'> & {
    courseId?: string | undefined;
    includePersonal: boolean;
    /** Expresión ya escapada (ver `accentInsensitivePattern`). */
    titlePattern?: string;
    /** Máximo de resultados (sin él, todos). */
    limit?: number;
  },
): Promise<StoredEntry[]> {
  const { from, to } = query;
  let courseIds: string[];
  if (query.courseId === undefined) {
    courseIds = [
      ...new Set([...actor.enrolledCourses, ...actor.teachingCourses, ...actor.tutorCourses]),
    ];
  } else {
    const courseId = query.courseId.toLowerCase();
    authorize(actor, { action: 'calendar:read', courseId });
    courseIds = [courseId];
  }

  const clauses: Record<string, unknown>[] = [];
  // La jefatura ve, como profesorado, todos los cursos: sin filtro, cualquier entrada de curso.
  if (actor.headOfStudies && query.courseId === undefined) {
    clauses.push({ courseId: trusted({ $ne: null }) });
  }
  const staffCourses = courseIds.filter(
    (c) =>
      (actor.headOfStudies && query.courseId !== undefined) ||
      actor.teachingCourses.has(c) ||
      actor.tutorCourses.has(c),
  );
  if (staffCourses.length > 0) {
    clauses.push({ courseId: trusted({ $in: staffCourses.map((c) => new Types.ObjectId(c)) }) });
  }

  const studentCourses = courseIds.filter((c) => actor.enrolledCourses.has(c));
  if (studentCourses.length > 0) {
    const enrollments = await Enrollment.find(
      {
        studentId: new Types.ObjectId(actor.id),
        courseId: trusted({ $in: studentCourses.map((c) => new Types.ObjectId(c)) }),
      },
      { courseId: 1, subjectIds: 1 },
    ).lean();
    const me = new Types.ObjectId(actor.id);
    for (const enrollment of enrollments) {
      // Sin asignaturas concretas en la matrícula: ve todas las del curso.
      const subjects =
        enrollment.subjectIds.length > 0
          ? [{ subjectId: null }, { subjectId: trusted({ $in: enrollment.subjectIds }) }]
          : [{}];
      clauses.push({
        courseId: enrollment.courseId,
        $and: [
          { $or: subjects },
          { $or: [{ hidden: false, visibility: 'course' }, { authorId: me }] },
        ],
      });
    }
  }

  if (query.includePersonal) {
    clauses.push({ type: 'personal_note', authorId: new Types.ObjectId(actor.id) });
  }
  if (clauses.length === 0) return [];

  return Entry.find({
    deletedAt: null,
    // Las fechas `YYYY-MM-DD` se comparan como texto: el orden alfabético es el cronológico.
    date: trusted({ $lte: to }),
    endDate: trusted({ $gte: from }),
    $or: clauses,
    ...(query.subjectId ? { subjectId: new Types.ObjectId(query.subjectId) } : {}),
    ...(query.type ? { type: eq(query.type) } : {}),
    ...(query.titlePattern
      ? { title: trusted({ $regex: query.titlePattern, $options: 'i' }) }
      : {}),
  })
    .sort({ date: 1, time: 1, _id: 1 })
    .limit(query.limit ?? 0)
    .lean();
}

/** Historial de una entrada (también si está borrada), para el profesorado del curso. */
export async function getEntryHistory(
  actor: Actor,
  id: Types.ObjectId,
  page: { cursor?: string | undefined; limit: number },
): Promise<
  Page<{
    id: string;
    action: HistoryAction;
    actor: { id: string; name: string };
    changes: { field: TrackedField; from: string | null; to: string | null }[];
    at: string;
  }>
> {
  const entry = await Entry.findById(id, { courseId: 1 }).lean();
  if (!entry?.courseId) throw notFound();
  authorize(actor, { action: 'entry:history', courseId: entry.courseId.toString() });

  const docs = await EntryChange.find({ entryId: id, ...afterCursor(page.cursor) })
    .sort({ _id: 1 })
    .limit(page.limit + 1)
    .lean();
  const actorIds = [...new Set(docs.map((d) => d.actorId.toString()))];
  const users = await User.find(
    { _id: trusted({ $in: actorIds.map((a) => new Types.ObjectId(a)) }) },
    { name: 1 },
  ).lean();
  const names = new Map(users.map((u) => [u._id.toString(), u.name]));
  return toPage(docs, page.limit, (d) => ({
    id: d._id.toString(),
    action: d.action,
    actor: { id: d.actorId.toString(), name: names.get(d.actorId.toString()) ?? '' },
    changes: d.changes.map((c) => ({ field: c.field, from: c.from ?? null, to: c.to ?? null })),
    at: d.at.toISOString(),
  }));
}
