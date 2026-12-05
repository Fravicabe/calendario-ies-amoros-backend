import type { Types } from 'mongoose';
import { performance } from 'node:perf_hooks';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, weekday } from '../../src/lib/dates.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Entry } from '../../src/modules/entries/model.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  newCourse,
  newSubject,
  newUser,
  type Client,
} from '../helpers/api.js';
import { startTestDb, stopTestDb } from '../helpers/mongo.js';

// Prueba de carga ligera (T039): GET /calendar con los datos de un curso completo de un
// instituto pequeño. Va en proceso (sin red), así que mide la aplicación y MongoDB, no
// Vercel ni Atlas; sirve para detectar consultas sin índice o N+1 al cambiar el código.
// Solo datos inventados.
const { app } = buildApi();

const P95_LIMIT_MS = 300;
const COURSES = 10;
const SUBJECTS_PER_COURSE = 6;
const STUDENTS_PER_COURSE = 3;
const SCHOOL_START = '2026-09-09';
const SCHOOL_END = '2027-06-18';
const MONTH = 'from=2026-11-01&to=2026-11-30';
const QUARTER = 'from=2026-11-01&to=2027-01-31';

const percentile = (sorted: number[], p: number) =>
  sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] ?? 0;

interface Setup {
  student: Client;
  teacher: Client;
  teacherCourseIds: Types.ObjectId[];
  total: number;
}
let setup: Setup;

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
  await Promise.all([Entry.syncIndexes(), Enrollment.syncIndexes()]);

  const teacher = await newUser('teacher', 'Profe con muchos cursos');
  const author = await newUser('teacher', 'Profe autor');
  const courses = await Promise.all(
    Array.from({ length: COURSES }, (_, i) => newCourse(`Curso ${String(i)}`)),
  );
  let student: Awaited<ReturnType<typeof newUser>> | undefined;
  const entries: Record<string, unknown>[] = [];

  for (const [c, course] of courses.entries()) {
    const subjects = await Promise.all(
      Array.from({ length: SUBJECTS_PER_COURSE }, (_, s) =>
        // El profesor de la prueba imparte una asignatura en la mitad de los cursos.
        newSubject(
          `Asignatura ${String(c)}-${String(s)}`,
          [course._id],
          [s === 0 && c % 2 === 0 ? teacher._id : author._id],
        ),
      ),
    );
    for (let s = 0; s < STUDENTS_PER_COURSE; s++) {
      const alumno = await newUser('student', `Alumno ${String(c)}-${String(s)}`);
      await enroll(alumno._id, course._id);
      if (c === 0 && s === 0) student = alumno;
    }

    // Un curso escolar: de lunes a viernes, entre 1 y 2 elementos al día cada semana.
    let n = 0;
    for (let day = SCHOOL_START; day <= SCHOOL_END; day = addDays(day, 1)) {
      if (weekday(day) === 0 || weekday(day) === 6) continue;
      n += 1;
      const subject = subjects[n % SUBJECTS_PER_COURSE];
      if (n % 3 === 0) {
        entries.push({
          type: n % 6 === 0 ? 'exam' : 'assignment',
          title: `Elemento ${String(n)}`,
          date: day,
          endDate: day,
          courseId: course._id,
          subjectId: subject?._id,
          authorId: author._id,
          visibility: 'course',
        });
      }
      if (n % 7 === 0) {
        entries.push({
          type: 'group_note',
          title: `Nota ${String(n)}`,
          date: day,
          endDate: addDays(day, 2),
          courseId: course._id,
          authorId: author._id,
          visibility: n % 14 === 0 ? 'teachers' : 'course',
        });
      }
    }
  }
  if (!student) throw new Error('Falta el alumno de la prueba');
  for (let i = 0; i < 60; i++) {
    entries.push({
      type: 'personal_note',
      title: `Personal ${String(i)}`,
      date: addDays(SCHOOL_START, i * 4),
      endDate: addDays(SCHOOL_START, i * 4),
      authorId: student._id,
      visibility: 'private',
    });
  }
  await Entry.insertMany(entries);

  setup = {
    student: await clientFor(app, student),
    teacher: await clientFor(app, teacher),
    teacherCourseIds: courses.filter((_, i) => i % 2 === 0).map((c) => c._id),
    total: entries.length,
  };
}, 300_000);
afterAll(stopTestDb);

/** Tiempos (ms) de `runs` peticiones, de `parallel` en `parallel`, tras unas de calentamiento. */
async function measure(client: Client, query: string, runs = 100, parallel = 1) {
  // El límite de peticiones por IP (600/min) no es lo que se mide aquí.
  await RateLimit.deleteMany({});
  for (let i = 0; i < 5; i++) await client.get(`/calendar?${query}`);
  const times: number[] = [];
  for (let done = 0; done < runs; done += parallel) {
    await Promise.all(
      Array.from({ length: parallel }, async () => {
        const start = performance.now();
        const res = await client.get(`/calendar?${query}`);
        times.push(performance.now() - start);
        expect(res.status).toBe(200);
      }),
    );
  }
  times.sort((a, b) => a - b);
  return { p50: percentile(times, 0.5), p95: percentile(times, 0.95), max: times.at(-1) ?? 0 };
}

function report(name: string, r: { p50: number; p95: number; max: number }) {
  const f = (ms: number) => `${ms.toFixed(1)} ms`;
  process.stdout.write(`[carga] ${name}: p50 ${f(r.p50)}, p95 ${f(r.p95)}, máx ${f(r.max)}\n`);
}

describe('GET /calendar con un curso escolar completo (T039)', () => {
  it('hay datos de un año completo', async () => {
    expect(setup.total).toBeGreaterThan(1000);
    expect(await Entry.countDocuments()).toBe(setup.total);
  });

  it(`alumnado, un mes: p95 por debajo de ${String(P95_LIMIT_MS)} ms`, async () => {
    const r = await measure(setup.student, MONTH);
    report('alumno, un mes', r);
    expect(r.p95).toBeLessThan(P95_LIMIT_MS);
  });

  it(`alumnado, el rango máximo (92 días): p95 por debajo de ${String(P95_LIMIT_MS)} ms`, async () => {
    const r = await measure(setup.student, QUARTER);
    report('alumno, 92 días', r);
    expect(r.p95).toBeLessThan(P95_LIMIT_MS);
  });

  it(`profesorado de 5 cursos, un mes y 92 días: p95 por debajo de ${String(P95_LIMIT_MS)} ms`, async () => {
    const month = await measure(setup.teacher, MONTH);
    const quarter = await measure(setup.teacher, QUARTER);
    report('profesor (5 cursos), un mes', month);
    report('profesor (5 cursos), 92 días', quarter);
    expect(month.p95).toBeLessThan(P95_LIMIT_MS);
    expect(quarter.p95).toBeLessThan(P95_LIMIT_MS);
  });

  it(`con 10 peticiones simultáneas, p95 por debajo de ${String(P95_LIMIT_MS)} ms`, async () => {
    const r = await measure(setup.teacher, QUARTER, 100, 10);
    report('profesor, 10 en paralelo', r);
    expect(r.p95).toBeLessThan(P95_LIMIT_MS);
  });

  it('la consulta usa el índice por curso y fecha y no recorre toda la colección', async () => {
    const filter = {
      deletedAt: null,
      date: { $lte: '2026-11-30' },
      endDate: { $gte: '2026-11-01' },
      $or: [{ courseId: { $in: setup.teacherCourseIds } }],
    };
    const plan = (await Entry.collection.find(filter).explain('executionStats')) as {
      queryPlanner: { winningPlan: unknown };
      executionStats: { totalDocsExamined: number };
    };
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).toContain('IXSCAN');
    expect(JSON.stringify(plan.queryPlanner.winningPlan)).not.toContain('COLLSCAN');
    expect(plan.executionStats.totalDocsExamined).toBeLessThan(setup.total / 2);
  });
});
