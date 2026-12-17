import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Entry } from '../../src/modules/entries/model.js';
import { SchoolCalendar } from '../../src/modules/school-calendar/model.js';
import { Settings } from '../../src/modules/settings/model.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  type Client,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados (las fechas de festivos son las oficiales precargadas).
const { app } = buildApi();

interface ErrorWithDetails {
  error: { code: string; details?: unknown };
}
interface WorkloadBody {
  limits: Record<string, number>;
  weeks: { week: string; start: string; exams: number; assignments: number; overloaded: boolean }[];
  days: {
    date: string;
    lective: boolean;
    nonLective?: { reason: string; name?: string };
    exams: number;
    assignments: number;
    groupNotes: number;
    loaded: boolean;
  }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    RateLimit.syncIndexes(),
    Settings.syncIndexes(),
    SchoolCalendar.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/** 1º DAW (2026-2027) con dos asignaturas que imparte `profe`; `tutora` es la tutora. */
async function setup(academicYear = '2026-2027') {
  const [profe, tutora, alumna, delegada, ajeno] = await Promise.all([
    newUser('teacher', 'Profe'),
    newUser('teacher', 'Tutora'),
    newUser('student', 'Alumna'),
    newUser('student', 'Delegada'),
    newUser('teacher', 'De otro curso'),
  ]);
  const course = await newCourse('1º DAW', {
    academicYear,
    tutorId: tutora._id,
    delegateId: delegada._id,
  });
  const prog = await newSubject('Programación', [course._id], [profe._id], academicYear);
  const bd = await newSubject('BD', [course._id], [profe._id], academicYear);
  await Promise.all([enroll(alumna._id, course._id), enroll(delegada._id, course._id)]);
  const client = await clientFor(app, profe);
  const add = (type: 'exam' | 'assignment', date: string, extra: object = {}) =>
    client.post('/entries', {
      type,
      title: `${type} ${date}`,
      date,
      courseId: course.id,
      subjectId: prog.id,
      ...extra,
    });
  return {
    course,
    prog,
    bd,
    profe: client,
    tutora: await clientFor(app, tutora),
    alumna: await clientFor(app, alumna),
    alumnaId: alumna._id,
    delegada: await clientFor(app, delegada),
    ajeno: await clientFor(app, ajeno),
    add,
  };
}

async function expectCreated(res: Promise<{ status: number; body: unknown }>) {
  const r = await res;
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body as { id: string };
}

const details = (res: { body: unknown }) => (res.body as ErrorWithDetails).error.details;

describe('aviso de sobrecarga en POST /entries', () => {
  it('el cuarto examen de la semana avisa y se guarda si se confirma', async () => {
    const s = await setup();
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      await expectCreated(s.add('exam', date));
    }
    const res = await s.add('exam', '2026-11-19');
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('WORKLOAD_LIMIT_EXCEEDED');
    expect(details(res)).toEqual({
      overloads: [{ limit: 'maxExamsPerWeek', max: 3, count: 4, period: '2026-W47' }],
    });
    expect(await Entry.countDocuments()).toBe(3);

    await expectCreated(s.add('exam', '2026-11-19', { confirmOverload: true }));
    // La semana siguiente empieza de cero.
    await expectCreated(s.add('exam', '2026-11-23'));
  });

  it('el tercer examen del mismo día avisa', async () => {
    const s = await setup();
    await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('exam', '2026-11-17', { subjectId: s.bd.id }));
    const res = await s.add('exam', '2026-11-17');
    expect(res.status).toBe(409);
    expect(details(res)).toEqual({
      overloads: [{ limit: 'maxExamsPerDay', max: 2, count: 3, period: '2026-11-17' }],
    });
  });

  it('2 exámenes y 1 entrega es el límite del día: un cuarto elemento avisa', async () => {
    const s = await setup();
    await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('assignment', '2026-11-17'));
    const res = await s.add('assignment', '2026-11-17');
    expect(res.status).toBe(409);
    expect(details(res)).toEqual({
      overloads: [{ limit: 'maxItemsPerDay', max: 3, count: 4, period: '2026-11-17' }],
    });
  });

  it('las entregas no cuentan para el límite semanal de exámenes', async () => {
    const s = await setup();
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']) {
      await expectCreated(s.add('assignment', date));
    }
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      await expectCreated(s.add('exam', date));
    }
  });

  it('los eventos y las notas del grupo no avisan ni suman', async () => {
    const s = await setup();
    for (let i = 0; i < 4; i += 1) {
      await expectCreated(
        s.profe.post('/entries', {
          type: 'event',
          title: `Evento ${String(i)}`,
          date: '2026-11-17',
          courseId: s.course.id,
        }),
      );
    }
    await expectCreated(
      s.delegada.post('/entries', {
        type: 'group_note',
        title: 'Nota',
        date: '2026-11-17',
        courseId: s.course.id,
      }),
    );
    await expectCreated(s.add('exam', '2026-11-17'));
  });

  it('respeta los límites cambiados desde el panel', async () => {
    const s = await setup();
    await Settings.updateOne({ key: 'global' }, { maxExamsPerWeek: 1 }, { upsert: true });
    await expectCreated(s.add('exam', '2026-11-16'));
    const res = await s.add('exam', '2026-11-18');
    expect(res.status).toBe(409);
    expect(details(res)).toMatchObject({
      overloads: [{ limit: 'maxExamsPerWeek', max: 1, count: 2 }],
    });
  });

  it('una semana que cruza el año cuenta entera (curso sin calendario escolar)', async () => {
    const s = await setup('2030-2031');
    for (const date of ['2030-12-30', '2030-12-31', '2031-01-01']) {
      await expectCreated(s.add('exam', date));
    }
    const res = await s.add('exam', '2031-01-02');
    expect(res.status).toBe(409);
    expect(details(res)).toMatchObject({ overloads: [{ period: '2031-W01', count: 4 }] });
  });

  it('las entradas borradas no cuentan', async () => {
    const s = await setup();
    const first = await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('exam', '2026-11-17'));
    await s.profe.delete(`/entries/${first.id}`);
    await expectCreated(s.add('exam', '2026-11-17'));
  });
});

describe('aviso de día no lectivo', () => {
  it('festivo oficial y fin de semana avisan; se guarda si se confirma', async () => {
    const s = await setup();
    const holiday = await s.add('exam', '2026-12-08');
    expect(holiday.status).toBe(409);
    expect(errorOf(holiday).code).toBe('NON_LECTIVE_DAY');
    expect(details(holiday)).toMatchObject({ date: '2026-12-08', reason: 'holiday' });
    expect((details(holiday) as { name: string }).name).not.toBe('');

    const weekend = await s.add('exam', '2026-11-21');
    expect(details(weekend)).toEqual({ date: '2026-11-21', reason: 'weekend' });

    const beforeClasses = await s.add('exam', '2026-09-07');
    expect(details(beforeClasses)).toEqual({ date: '2026-09-07', reason: 'no_classes' });

    await expectCreated(s.add('exam', '2026-11-21', { confirmNonLective: true }));
  });

  it('las entregas y los eventos en un día sin clase se guardan sin aviso', async () => {
    const s = await setup();
    await expectCreated(s.add('assignment', '2026-11-21'));
    await expectCreated(s.add('assignment', '2026-12-08'));
    for (const date of ['2026-11-22', '2026-12-08']) {
      await expectCreated(
        s.profe.post('/entries', {
          type: 'event',
          title: 'Excursión',
          date,
          courseId: s.course.id,
        }),
      );
    }
  });

  it('mover una entrega a un día sin clase no avisa', async () => {
    const s = await setup();
    const assignment = await expectCreated(s.add('assignment', '2026-12-07'));
    const res = await s.profe.patch(`/entries/${assignment.id}`, { date: '2026-12-08' });
    expect(res.status).toBe(200);
  });

  it('un día añadido por el profesorado también avisa', async () => {
    const s = await setup();
    await s.profe.get('/school-calendar?academicYear=2026-2027');
    await s.profe.post('/school-calendar/2026-2027/days', {
      from: '2027-02-15',
      name: { es: 'Libre disposición' },
      scope: 'school',
    });
    const res = await s.add('exam', '2027-02-15');
    expect(details(res)).toEqual({
      date: '2027-02-15',
      reason: 'holiday',
      name: 'Libre disposición',
    });
  });

  it('los exámenes en días no lectivos no cuentan para la carga', async () => {
    const s = await setup();
    // Semana del 7 al 11 de diciembre: el 8 es festivo.
    await expectCreated(s.add('exam', '2026-12-08', { confirmNonLective: true }));
    for (const date of ['2026-12-09', '2026-12-10', '2026-12-11']) {
      await expectCreated(s.add('exam', date));
    }
  });
});

describe('PATCH /entries/:id al cambiar el tipo', () => {
  it('convertir una entrega en examen en una semana llena avisa y se guarda si se confirma', async () => {
    const s = await setup();
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      await expectCreated(s.add('exam', date));
    }
    const delivery = await expectCreated(s.add('assignment', '2026-11-19'));
    const path = `/entries/${delivery.id}`;
    const retyped = await s.profe.patch(path, { type: 'exam' });
    expect(retyped.status).toBe(409);
    expect(errorOf(retyped).code).toBe('WORKLOAD_LIMIT_EXCEEDED');
    expect((await Entry.findById(delivery.id).lean())?.type).toBe('assignment');
    const confirmed = await s.profe.patch(path, { type: 'exam', confirmOverload: true });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body).toMatchObject({ type: 'exam' });
  });
});

describe('PATCH /entries/:id al cambiar la fecha', () => {
  it('mover un examen a una semana llena avisa; cambiar solo el título, no', async () => {
    const s = await setup();
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18']) {
      await expectCreated(s.add('exam', date));
    }
    const other = await expectCreated(s.add('exam', '2026-11-24'));
    const path = `/entries/${other.id}`;
    const moved = await s.profe.patch(path, { date: '2026-11-19' });
    expect(moved.status).toBe(409);
    expect(errorOf(moved).code).toBe('WORKLOAD_LIMIT_EXCEEDED');
    expect((await s.profe.patch(path, { date: '2026-11-19', confirmOverload: true })).status).toBe(
      200,
    );
    // Ya está en la semana llena: editar el título no vuelve a avisar.
    expect((await s.profe.patch(path, { title: 'Recuperación' })).status).toBe(200);
    // Moverlo dentro de la misma semana no se cuenta a sí mismo dos veces.
    const sameDay = await s.profe.patch(`/entries/${other.id}`, { date: '2026-11-20' });
    expect(sameDay.status).toBe(409);
    expect(details(sameDay)).toMatchObject({ overloads: [{ count: 4 }] });
  });

  it('mover a un festivo avisa; solo las confirmaciones no cuentan como cambio', async () => {
    const s = await setup();
    const exam = await expectCreated(s.add('exam', '2026-12-07'));
    const res = await s.profe.patch(`/entries/${exam.id}`, { date: '2026-12-08' });
    expect(errorOf(res).code).toBe('NON_LECTIVE_DAY');
    expect((await s.profe.patch(`/entries/${exam.id}`, { confirmOverload: true })).status).toBe(
      400,
    );
  });
});

describe('GET /courses/:id/workload', () => {
  const path = (s: { course: { id: string } }, q = 'from=2026-11-16&to=2026-12-13') =>
    `/courses/${s.course.id}/workload?${q}`;

  async function filled() {
    const s = await setup();
    await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('exam', '2026-11-17'));
    await expectCreated(s.add('assignment', '2026-11-18'));
    await expectCreated(s.add('assignment', '2026-11-19'));
    await expectCreated(s.add('assignment', '2026-11-19'));
    await expectCreated(s.add('assignment', '2026-11-19'));
    await expectCreated(s.add('exam', '2026-12-08', { confirmNonLective: true }));
    await expectCreated(
      s.delegada.post('/entries', {
        type: 'group_note',
        title: 'Traer bata',
        date: '2026-11-18',
        courseId: s.course.id,
      }),
    );
    return s;
  }

  const day = (body: WorkloadBody, date: string) => body.days.find((d) => d.date === date);

  it('cuenta por día y por semana y marca los días cargados', async () => {
    const s = await filled();
    const res = await s.profe.get(path(s));
    expect(res.status).toBe(200);
    const body = res.body as WorkloadBody;
    expect(body.limits).toEqual({ maxExamsPerWeek: 3, maxExamsPerDay: 2, maxItemsPerDay: 3 });
    expect(body.days).toHaveLength(28);

    // 2 exámenes: día cargado. 3 entregas: también. 1 entrega y una nota: no.
    expect(day(body, '2026-11-17')).toMatchObject({ exams: 2, assignments: 0, loaded: true });
    expect(day(body, '2026-11-19')).toMatchObject({ exams: 0, assignments: 3, loaded: true });
    expect(day(body, '2026-11-18')).toMatchObject({ assignments: 1, groupNotes: 1, loaded: false });

    // El examen del festivo se ve, pero no carga el día ni suma a los exámenes de la semana.
    expect(day(body, '2026-12-08')).toMatchObject({
      lective: false,
      nonLective: { reason: 'holiday' },
      exams: 1,
      loaded: false,
    });
    expect(day(body, '2026-11-21')).toMatchObject({
      lective: false,
      nonLective: { reason: 'weekend' },
    });

    expect(body.weeks.map((w) => [w.week, w.exams, w.assignments])).toEqual([
      ['2026-W47', 2, 4],
      ['2026-W48', 0, 0],
      ['2026-W49', 0, 0],
      ['2026-W50', 0, 0],
    ]);
  });

  it('las entregas en fin de semana o festivo suman a la semana; los exámenes no', async () => {
    const s = await filled();
    // Entregas el domingo 22 de noviembre y el martes 8 de diciembre (festivo): no avisan.
    await expectCreated(s.add('assignment', '2026-11-22'));
    await expectCreated(s.add('assignment', '2026-12-08'));
    await expectCreated(s.add('assignment', '2026-12-08'));
    const body = (await s.profe.get(path(s))).body as WorkloadBody;

    // El día no lectivo muestra sus entregas, pero no se marca como cargado.
    expect(day(body, '2026-12-08')).toMatchObject({
      lective: false,
      exams: 1,
      assignments: 2,
      loaded: false,
    });
    expect(day(body, '2026-11-22')).toMatchObject({ lective: false, assignments: 1 });

    // Las entregas cuentan en la semana; el examen en festivo sigue sin sumar.
    expect(body.weeks.map((w) => [w.week, w.exams, w.assignments])).toEqual([
      ['2026-W47', 2, 5],
      ['2026-W48', 0, 0],
      ['2026-W49', 0, 0],
      ['2026-W50', 0, 2],
    ]);
  });

  it('las semanas se completan aunque el rango empiece a mitad de semana', async () => {
    const s = await filled();
    const res = await s.tutora.get(path(s, 'from=2026-11-19&to=2026-11-19'));
    const body = res.body as WorkloadBody;
    expect(body.days.map((d) => d.date)).toEqual(['2026-11-19']);
    expect(body.weeks).toEqual([
      {
        week: '2026-W47',
        start: '2026-11-16',
        end: '2026-11-22',
        exams: 2,
        assignments: 4,
        overloaded: false,
      },
    ]);
  });

  it('una semana por encima del límite sale como sobrecargada', async () => {
    const s = await setup();
    for (const date of ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19']) {
      await expectCreated(s.add('exam', date, { confirmOverload: true }));
    }
    const body = (await s.profe.get(path(s, 'from=2026-11-16&to=2026-11-22'))).body as WorkloadBody;
    expect(body.weeks[0]).toMatchObject({ exams: 4, overloaded: true });
  });

  it('el profesorado, su tutor y el alumnado del curso; otros → 404', async () => {
    const s = await setup();
    for (const client of [s.tutora, s.alumna, s.delegada] as Client[]) {
      expect((await client.get(path(s))).status).toBe(200);
    }
    expect((await s.ajeno.get(path(s))).status).toBe(404);
    expect(
      (await s.profe.get('/courses/no-es-un-id/workload?from=2026-11-16&to=2026-11-20')).status,
    ).toBe(404);
  });

  it('el alumnado ve la carga de sus asignaturas y sin notas «solo profesorado»', async () => {
    const s = await filled();
    await expectCreated(
      s.profe.post('/entries', {
        type: 'exam',
        title: 'Examen de BD',
        date: '2026-11-20',
        courseId: s.course.id,
        subjectId: s.bd.id,
      }),
    );
    await expectCreated(
      s.delegada.post('/entries', {
        type: 'group_note',
        title: 'Solo para el profesorado',
        date: '2026-11-18',
        courseId: s.course.id,
        visibility: 'teachers',
      }),
    );
    const staff = (await s.profe.get(path(s))).body as WorkloadBody;
    expect(day(staff, '2026-11-18')).toMatchObject({ groupNotes: 2 });
    expect(day(staff, '2026-11-20')).toMatchObject({ exams: 1 });

    // Sin asignaturas en la matrícula, todas las del curso; la nota del profesorado no cuenta.
    const all = (await s.alumna.get(path(s))).body as WorkloadBody;
    expect(day(all, '2026-11-18')).toMatchObject({ groupNotes: 1 });
    expect(day(all, '2026-11-20')).toMatchObject({ exams: 1 });
    expect(all.weeks[0]).toMatchObject({ exams: 3, assignments: 4 });

    // Matriculada solo en Programación: el examen de BD no le suma.
    await Enrollment.updateOne(
      { studentId: s.alumnaId, courseId: s.course._id },
      { $set: { subjectIds: [s.prog._id] } },
    );
    const mine = (await s.alumna.get(path(s))).body as WorkloadBody;
    expect(day(mine, '2026-11-20')).toMatchObject({ exams: 0 });
    expect(mine.weeks[0]).toMatchObject({ exams: 2, assignments: 4 });
  });

  it('rango de más de 92 días o mal escrito → 400', async () => {
    const s = await setup();
    const res = await s.profe.get(path(s, 'from=2026-09-01&to=2026-12-02'));
    expect(errorOf(res).code).toBe('RANGE_TOO_LARGE');
    expect((await s.profe.get(path(s, 'from=2026-11-20&to=2026-11-16'))).status).toBe(400);
    expect((await s.profe.get(path(s, 'from=2026-11-16'))).status).toBe(400);
  });
});
