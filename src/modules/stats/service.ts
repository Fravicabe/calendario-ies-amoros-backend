import { trusted, type Types } from 'mongoose';
import {
  academicYearBounds,
  academicYearOf,
  addDays,
  daysBetween,
  isoWeek,
  madridDate,
  mondayOf,
} from '../../lib/dates.js';
import { eq } from '../../lib/mongo.js';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { Entry, EntryChange } from '../entries/model.js';
import { lectiveCalendarFor } from '../school-calendar/service.js';
import { getLimits } from '../settings/service.js';
import { Subject } from '../subjects/model.js';
import { User } from '../users/model.js';
import { lectiveDayChecker } from '../workload/service.js';
import type { StatsResponse } from './schemas.js';

export interface StatsDeps {
  now?: () => Date;
}

/** Semanas de la tabla de carga y de la gráfica de entradas publicadas. */
export const WORKLOAD_WEEKS = 6;
export const PUBLISHED_WEEKS = 8;
const TOP_SUBJECTS = 10;
const MAX_ALERTS = 20;
const NOTICE_DAYS = 7;
const STALE_INVITATION_MS = 7 * 86_400_000;

const STAT_TYPES = ['exam', 'assignment', 'event'] as const;
type StatType = (typeof STAT_TYPES)[number];

interface StatEntry {
  _id: Types.ObjectId;
  type: StatType;
  date: string;
  courseId: Types.ObjectId;
  subjectId?: Types.ObjectId | null;
  createdAt: Date;
}

function countTypes(entries: readonly StatEntry[]) {
  return {
    exams: entries.filter((e) => e.type === 'exam').length,
    assignments: entries.filter((e) => e.type === 'assignment').length,
    events: entries.filter((e) => e.type === 'event').length,
  };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? 0)
    : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * Estadísticas del centro para jefatura: carga, antelación, uso y avisos. Solo cifras por
 * curso y asignatura (decisión del usuario, 2026-12-06): nunca nombres de alumnos ni datos
 * por profesor. Los cursos archivados no cuentan.
 */
export async function getStats(
  requestedYear: string | undefined,
  deps: StatsDeps = {},
): Promise<StatsResponse> {
  const now = (deps.now ?? (() => new Date()))();
  const today = madridDate(now);
  const academicYear = requestedYear ?? academicYearOf(new Date(`${today}T12:00:00Z`));
  const { first, last } = academicYearBounds(academicYear);

  const courses = await Course.find(
    { academicYear: eq(academicYear), archived: false },
    { name: 1, tutorId: 1 },
  )
    .sort({ name: 1 })
    .lean();
  const courseIds = courses.map((c) => c._id);
  const nameOf = new Map(courses.map((c) => [c._id.toString(), c.name]));
  const ref = (id: Types.ObjectId) => ({
    courseId: id.toString(),
    name: nameOf.get(id.toString()) ?? '',
  });

  const [limits, calendar, entries, enrollments, staff, staleInvitations] = await Promise.all([
    getLimits(),
    lectiveCalendarFor(academicYear),
    Entry.find(
      {
        courseId: trusted({ $in: courseIds }),
        deletedAt: null,
        type: trusted({ $in: [...STAT_TYPES] }),
        date: trusted({ $gte: first, $lte: last }),
      },
      { type: 1, date: 1, courseId: 1, subjectId: 1, createdAt: 1 },
    ).lean<StatEntry[]>(),
    Enrollment.find({ courseId: trusted({ $in: courseIds }) }, { studentId: 1 }).lean(),
    User.aggregate<{ _id: string; count: number }>([
      { $match: { role: 'teacher', status: { $in: ['active', 'invited'] } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    User.countDocuments({
      role: trusted({ $in: ['teacher', 'admin'] }),
      status: 'invited',
      createdAt: trusted({ $lt: new Date(now.getTime() - STALE_INVITATION_MS) }),
    }),
  ]);
  const isLective = lectiveDayChecker(calendar);
  const graded = entries.filter((e) => e.type !== 'event');

  // Próximos 30 días frente a los 30 anteriores.
  const inRange = (from: string, to: string) =>
    entries.filter((e) => e.date >= from && e.date <= to);
  const upcoming = {
    next30Days: countTypes(inRange(today, addDays(today, 29))),
    previous30Days: countTypes(inRange(addDays(today, -30), addDays(today, -1))),
  };

  // Carga por curso y semana, como la vista de carga: los exámenes, solo en días con clase;
  // las entregas, todas, también las que vencen en fin de semana o festivo.
  const firstMonday = mondayOf(today);
  const weeks = Array.from({ length: WORKLOAD_WEEKS }, (_, i) => {
    const start = addDays(firstMonday, i * 7);
    const end = addDays(start, 6);
    let lective = false;
    for (let d = start; d <= end; d = addDays(d, 1)) lective ||= isLective(d);
    return { week: isoWeek(start), start, end, lective };
  });
  const overloadedWeeks: StatsResponse['alerts']['overloadedWeeks'] = [];
  const workloadCourses = courses.map((course) => {
    const own = graded.filter((e) => e.courseId.equals(course._id));
    const cells = weeks.map((w) => {
      const inWeek = own.filter((e) => e.date >= w.start && e.date <= w.end);
      const exams = inWeek.filter((e) => e.type === 'exam' && isLective(e.date)).length;
      const assignments = inWeek.filter((e) => e.type === 'assignment').length;
      const overloaded = exams > limits.maxExamsPerWeek;
      if (overloaded) overloadedWeeks.push({ ...ref(course._id), ...w, exams });
      return { exams, assignments, overloaded };
    });
    return { ...ref(course._id), cells };
  });

  // Entradas publicadas por semana (según cuándo se crearon, en hora de España).
  const publishedStart = addDays(firstMonday, -7 * (PUBLISHED_WEEKS - 1));
  const created = entries.map((e) => madridDate(e.createdAt));
  const publishedByWeek = Array.from({ length: PUBLISHED_WEEKS }, (_, i) => {
    const start = addDays(publishedStart, i * 7);
    const end = addDays(start, 6);
    return {
      week: isoWeek(start),
      start,
      count: created.filter((d) => d >= start && d <= end).length,
    };
  });

  // Antelación con la que se publica cada examen y cuántos cambian de fecha.
  const exams = entries.filter((e) => e.type === 'exam');
  const leadOf = (e: StatEntry) => daysBetween(madridDate(e.createdAt), e.date);
  const rescheduledIds = new Set(
    (
      await EntryChange.distinct('entryId', {
        entryId: trusted({ $in: exams.map((e) => e._id) }),
        action: 'update',
        'changes.field': 'date',
      })
    ).map(String),
  );
  const leadTime = {
    medianDays: median(exams.map(leadOf)),
    courses: courses.map((course) => {
      const own = exams.filter((e) => e.courseId.equals(course._id));
      return {
        ...ref(course._id),
        exams: own.length,
        withSevenDaysNotice: own.filter((e) => leadOf(e) >= NOTICE_DAYS).length,
        rescheduled: own.filter((e) => rescheduledIds.has(e._id.toString())).length,
      };
    }),
  };

  // Exámenes y entregas por asignatura, en todo el centro y dentro de cada curso: una
  // asignatura común, como IPE, se imparte en varios cursos y cuenta aparte en cada uno.
  interface Counts {
    exams: number;
    assignments: number;
  }
  const perSubject = new Map<string, Counts>();
  const perCourse = new Map<string, Map<string, Counts>>();
  const add = (counts: Map<string, Counts>, key: string, type: StatType) => {
    const c = counts.get(key) ?? { exams: 0, assignments: 0 };
    if (type === 'exam') c.exams += 1;
    else c.assignments += 1;
    counts.set(key, c);
  };
  for (const e of graded) {
    if (!e.subjectId) continue;
    const key = e.subjectId.toString();
    const courseKey = e.courseId.toString();
    const inCourse = perCourse.get(courseKey) ?? new Map<string, Counts>();
    perCourse.set(courseKey, inCourse);
    add(perSubject, key, e.type);
    add(inCourse, key, e.type);
  }
  const subjects = await Subject.find(
    { _id: trusted({ $in: [...perSubject.keys()] }) },
    { name: 1 },
  ).lean();
  const subjectName = new Map(subjects.map((s) => [s._id.toString(), s.name]));
  const subjectRows = (counts: Map<string, Counts>) =>
    [...counts]
      .flatMap(([subjectId, c]) => {
        const name = subjectName.get(subjectId);
        return name === undefined ? [] : [{ subjectId, name, ...c }];
      })
      .sort(
        (a, b) =>
          b.exams - a.exams || b.assignments - a.assignments || a.name.localeCompare(b.name),
      );
  const bySubject = subjectRows(perSubject).slice(0, TOP_SUBJECTS);
  const subjectsByCourse = courses.map((course) => ({
    ...ref(course._id),
    subjects: subjectRows(perCourse.get(course._id.toString()) ?? new Map<string, Counts>()),
  }));

  // Cuentas: profesorado de todo el centro; alumnado matriculado en los cursos del año.
  const studentIds = [
    ...new Map(enrollments.map((e) => [e.studentId.toString(), e.studentId])).values(),
  ];
  const students = await User.aggregate<{ _id: string; count: number }>([
    { $match: { _id: { $in: studentIds }, status: { $in: ['active', 'invited'] } } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const byStatus = (rows: { _id: string; count: number }[]) => ({
    active: rows.find((r) => r._id === 'active')?.count ?? 0,
    invited: rows.find((r) => r._id === 'invited')?.count ?? 0,
  });

  // Exámenes próximos puestos en un día sin clase (se confirmaron a pesar del aviso). Las
  // entregas no: vencer en fin de semana o en festivo es normal.
  const nonLectiveEntries = graded
    .filter((e) => e.type === 'exam' && e.date >= today && !isLective(e.date))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, MAX_ALERTS)
    .map((e) => ({ ...ref(e.courseId), date: e.date, type: e.type as 'exam' | 'assignment' }));

  return {
    academicYear,
    today,
    limits: {
      maxExamsPerWeek: limits.maxExamsPerWeek,
      maxExamsPerDay: limits.maxExamsPerDay,
      maxItemsPerDay: limits.maxItemsPerDay,
    },
    upcoming,
    workload: { weeks, courses: workloadCourses },
    publishedByWeek,
    leadTime,
    bySubject,
    subjectsByCourse,
    accounts: { teachers: byStatus(staff), students: byStatus(students) },
    alerts: {
      overloadedWeeks: overloadedWeeks.slice(0, MAX_ALERTS),
      nonLectiveEntries,
      coursesWithoutTutor: courses.filter((c) => !c.tutorId).map((c) => ref(c._id)),
      staleInvitations,
    },
  };
}
