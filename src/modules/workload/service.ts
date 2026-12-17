import { trusted, type Types } from 'mongoose';
import { addDays, daysBetween, isoWeek, mondayOf, weekday } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Entry, GRADED_TYPES } from '../entries/model.js';
import { isLectiveDay, nonLectiveDayOn } from '../school-calendar/lective.js';
import { lectiveCalendarFor, type LectiveCalendarDays } from '../school-calendar/service.js';
import { getLimits } from '../settings/service.js';

/** Rango máximo de la vista de carga, igual que el del calendario. */
export const MAX_WORKLOAD_DAYS = 92;

export type WorkloadLimit = 'maxExamsPerWeek' | 'maxExamsPerDay' | 'maxItemsPerDay';
type Graded = (typeof GRADED_TYPES)[number];

export interface Overload {
  limit: WorkloadLimit;
  max: number;
  /** Cuántos habría contando el nuevo. */
  count: number;
  /** Semana ISO (límite semanal) o fecha (límites diarios). */
  period: string;
}

export interface NonLectiveWarning {
  date: string;
  reason: 'weekend' | 'holiday' | 'no_classes';
  /** Nombre del festivo o vacaciones, si es uno. */
  name?: string;
}

const isWeekend = (date: string) => [0, 6].includes(weekday(date));

/** ¿Hay clase ese día? Sin calendario escolar, de lunes a viernes. */
export function lectiveDayChecker(calendar: LectiveCalendarDays | null) {
  return (date: string) => (calendar ? isLectiveDay(calendar, date) : !isWeekend(date));
}

/** Por qué no hay clase ese día, o `null` si la hay. */
export function nonLectiveWarning(
  calendar: LectiveCalendarDays | null,
  date: string,
): NonLectiveWarning | null {
  if (isWeekend(date)) return { date, reason: 'weekend' };
  if (!calendar) return null;
  const day = nonLectiveDayOn(calendar.nonLectiveDays, date);
  if (day) return { date, reason: 'holiday', name: day.name };
  if (date < calendar.startDate || date > calendar.endDate) return { date, reason: 'no_classes' };
  return null;
}

/**
 * Exámenes y entregas sin borrar de un curso entre dos fechas (incluidas). `subjectIds`
 * limita a esas asignaturas (las de la matrícula de un alumno).
 */
function gradedEntries(
  courseId: Types.ObjectId,
  from: string,
  to: string,
  options: { excludeId?: Types.ObjectId; subjectIds?: readonly Types.ObjectId[] } = {},
) {
  const { excludeId, subjectIds } = options;
  return Entry.find(
    {
      courseId,
      deletedAt: null,
      type: trusted({ $in: [...GRADED_TYPES] }),
      // Las fechas `YYYY-MM-DD` se comparan como texto: el orden alfabético es el cronológico.
      date: trusted({ $gte: from, $lte: to }),
      ...(excludeId ? { _id: trusted({ $ne: excludeId }) } : {}),
      ...(subjectIds ? { subjectId: trusted({ $in: [...subjectIds] }) } : {}),
    },
    { type: 1, date: 1 },
  ).lean();
}

/**
 * Límites que se superarían al poner un examen o una entrega en esa fecha. Los días no
 * lectivos no cuentan para la carga (P3): un examen en festivo no supera nada. `excludeId`
 * es la propia entrada cuando se mueve de fecha.
 */
export async function overloadsFor(params: {
  courseId: Types.ObjectId;
  calendar: LectiveCalendarDays | null;
  type: Graded;
  date: string;
  excludeId?: Types.ObjectId;
}): Promise<Overload[]> {
  const { courseId, calendar, type, date, excludeId } = params;
  const isLective = lectiveDayChecker(calendar);
  if (!isLective(date)) return [];

  const monday = mondayOf(date);
  const [limits, entries] = await Promise.all([
    getLimits(),
    gradedEntries(courseId, monday, addDays(monday, 6), excludeId ? { excludeId } : {}),
  ]);
  const counted = entries.filter((e) => isLective(e.date));
  const isExam = type === 'exam' ? 1 : 0;
  const examsWeek = counted.filter((e) => e.type === 'exam').length + isExam;
  const sameDay = counted.filter((e) => e.date === date);
  const examsDay = sameDay.filter((e) => e.type === 'exam').length + isExam;
  const itemsDay = sameDay.length + 1;

  const overloads: Overload[] = [];
  if (isExam && examsWeek > limits.maxExamsPerWeek) {
    overloads.push({
      limit: 'maxExamsPerWeek',
      max: limits.maxExamsPerWeek,
      count: examsWeek,
      period: isoWeek(date),
    });
  }
  if (isExam && examsDay > limits.maxExamsPerDay) {
    overloads.push({
      limit: 'maxExamsPerDay',
      max: limits.maxExamsPerDay,
      count: examsDay,
      period: date,
    });
  }
  if (itemsDay > limits.maxItemsPerDay) {
    overloads.push({
      limit: 'maxItemsPerDay',
      max: limits.maxItemsPerDay,
      count: itemsDay,
      period: date,
    });
  }
  return overloads;
}

export interface DayLoad {
  date: string;
  lective: boolean;
  nonLective?: NonLectiveWarning;
  exams: number;
  assignments: number;
  /** Notas del grupo visibles, como contexto: no suman a la carga. */
  groupNotes: number;
  /** "Día cargado": llega al máximo de exámenes o de elementos por día. */
  loaded: boolean;
}

export interface WeekLoad {
  week: string;
  start: string;
  end: string;
  /** Solo días lectivos: un examen en festivo es un error que se avisa aparte. */
  exams: number;
  /** Todas, también las que vencen en fin de semana o festivo: el trabajo se hace igual. */
  assignments: number;
  overloaded: boolean;
}

/**
 * Carga de un curso por semana ISO y por día, para la vista de carga (P3). Las semanas
 * se completan de lunes a domingo aunque el rango empiece o acabe a mitad de semana.
 * Con `studentId`, la de ese alumno: solo sus asignaturas (si su matrícula las limita) y
 * solo las notas del grupo que puede ver.
 */
export async function getWorkload(
  courseId: Types.ObjectId,
  from: string,
  to: string,
  studentId?: Types.ObjectId,
) {
  if (daysBetween(from, to) + 1 > MAX_WORKLOAD_DAYS) {
    throw new AppError(
      400,
      'RANGE_TOO_LARGE',
      `Se pueden pedir como mucho ${String(MAX_WORKLOAD_DAYS)} días`,
    );
  }
  const course = await Course.findById(courseId, { academicYear: 1 }).lean();
  if (!course) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');

  const firstMonday = mondayOf(from);
  const lastSunday = addDays(mondayOf(to), 6);
  // Sin asignaturas en la matrícula, el alumno ve todas las del curso (como en el calendario).
  const enrollment = studentId
    ? await Enrollment.findOne({ studentId, courseId }, { subjectIds: 1 }).lean()
    : null;
  const subjectIds = enrollment && enrollment.subjectIds.length > 0 ? enrollment.subjectIds : null;
  const [calendar, limits, graded, notes] = await Promise.all([
    lectiveCalendarFor(course.academicYear),
    getLimits(),
    gradedEntries(courseId, firstMonday, lastSunday, subjectIds ? { subjectIds } : {}),
    Entry.find(
      {
        courseId,
        deletedAt: null,
        hidden: false,
        type: 'group_note',
        ...(studentId ? { visibility: 'course' } : {}),
        date: trusted({ $gte: from, $lte: to }),
      },
      { date: 1 },
    ).lean(),
  ]);
  const isLective = lectiveDayChecker(calendar);
  const count = (date: string, type: string) =>
    graded.filter((e) => e.date === date && e.type === type).length;

  const days: DayLoad[] = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const lective = isLective(date);
    const exams = count(date, 'exam');
    const assignments = count(date, 'assignment');
    const warning = lective ? null : nonLectiveWarning(calendar, date);
    days.push({
      date,
      lective,
      ...(warning ? { nonLective: warning } : {}),
      exams,
      assignments,
      groupNotes: notes.filter((n) => n.date === date).length,
      loaded:
        lective && (exams >= limits.maxExamsPerDay || exams + assignments >= limits.maxItemsPerDay),
    });
  }

  const weeks: WeekLoad[] = [];
  for (let start = firstMonday; start <= lastSunday; start = addDays(start, 7)) {
    const end = addDays(start, 6);
    const inWeek = graded.filter((e) => e.date >= start && e.date <= end);
    const exams = inWeek.filter((e) => e.type === 'exam' && isLective(e.date)).length;
    weeks.push({
      week: isoWeek(start),
      start,
      end,
      exams,
      assignments: inWeek.filter((e) => e.type === 'assignment').length,
      overloaded: exams > limits.maxExamsPerWeek,
    });
  }

  return {
    courseId: courseId.toString(),
    from,
    to,
    limits: {
      maxExamsPerWeek: limits.maxExamsPerWeek,
      maxExamsPerDay: limits.maxExamsPerDay,
      maxItemsPerDay: limits.maxItemsPerDay,
    },
    weeks,
    days,
  };
}
