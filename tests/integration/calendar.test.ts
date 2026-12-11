import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Entry } from '../../src/modules/entries/model.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const { app } = buildApi();

interface CalendarBody {
  from: string;
  to: string;
  items: { title: string; type: string; date: string; canEdit: boolean; subjectId?: string }[];
  subjects: { id: string; name: string; color: number }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

const RANGE = 'from=2026-11-01&to=2026-11-30';
const titles = (res: { body: unknown }) => (res.body as CalendarBody).items.map((i) => i.title);

/**
 * 1º DAW (Programación, BD) y 2º DAW (Despliegue). `profe` imparte Programación en 1º y
 * Despliegue en 2º. `alumno` está en 1º solo con Programación; `delegada` en 1º con todo.
 */
async function setup() {
  const [profe, profeBd, alumno, delegada, ajeno] = await Promise.all([
    newUser('teacher', 'Profe'),
    newUser('teacher', 'Profe BD'),
    newUser('student', 'Alumno'),
    newUser('student', 'Delegada'),
    newUser('student', 'De 2º'),
  ]);
  const primero = await newCourse('1º DAW', { delegateId: delegada._id });
  const segundo = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [primero._id], [profe._id]);
  const bd = await newSubject('BD', [primero._id], [profeBd._id]);
  const desp = await newSubject('Despliegue', [segundo._id], [profe._id]);
  await Promise.all([
    Enrollment.create({ studentId: alumno._id, courseId: primero._id, subjectIds: [prog._id] }),
    enroll(delegada._id, primero._id),
    enroll(ajeno._id, segundo._id),
  ]);
  const c = {
    profe: await clientFor(app, profe),
    profeBd: await clientFor(app, profeBd),
    alumno: await clientFor(app, alumno),
    delegada: await clientFor(app, delegada),
    ajeno: await clientFor(app, ajeno),
  };
  const post = async (client: typeof c.profe, body: object) => {
    const res = await client.post('/entries', body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
  };
  const p = primero.id;
  await post(c.profe, {
    type: 'exam',
    title: 'Examen Prog',
    date: '2026-11-10',
    courseId: p,
    subjectId: prog.id,
  });
  await post(c.profeBd, {
    type: 'assignment',
    title: 'Entrega BD',
    date: '2026-11-12',
    courseId: p,
    subjectId: bd.id,
  });
  await post(c.profe, { type: 'event', title: 'Excursión', date: '2026-11-05', courseId: p });
  await post(c.profe, {
    type: 'exam',
    title: 'Examen Despliegue',
    date: '2026-11-11',
    courseId: segundo.id,
    subjectId: desp.id,
  });
  await post(c.delegada, {
    type: 'group_note',
    title: 'Nota para todos',
    date: '2026-11-13',
    courseId: p,
  });
  await post(c.delegada, {
    type: 'group_note',
    title: 'Nota para profes',
    date: '2026-11-14',
    courseId: p,
    visibility: 'teachers',
  });
  await post(c.alumno, { type: 'personal_note', title: 'Mi nota', date: '2026-11-09' });
  await post(c.profe, { type: 'personal_note', title: 'Nota del profe', date: '2026-11-09' });
  // Fuera del rango pedido.
  await post(c.profe, {
    type: 'exam',
    title: 'Examen diciembre',
    date: '2026-12-15',
    courseId: p,
    subjectId: prog.id,
  });
  return { ...c, primero, segundo, prog, bd };
}

describe('GET /calendar', () => {
  it('el alumnado ve su curso, sus asignaturas y sus notas, ordenado por fecha', async () => {
    const s = await setup();
    const res = await s.alumno.get(`/calendar?${RANGE}`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ from: '2026-11-01', to: '2026-11-30' });
    // Sin BD (no está matriculado en ella), sin 2º DAW, sin la nota "solo profesorado" ni
    // notas personales ajenas.
    expect(titles(res)).toEqual(['Excursión', 'Mi nota', 'Examen Prog', 'Nota para todos']);
    // Solo los nombres de las asignaturas que aparecen (el alumnado no puede pedir la lista).
    expect((res.body as CalendarBody).subjects).toEqual([
      { id: s.prog.id, name: 'Programación', color: 0 },
    ]);
    expect(
      (res.body as CalendarBody).items.every((i) =>
        i.type === 'personal_note' ? i.canEdit : !i.canEdit,
      ),
    ).toBe(true);
  });

  it('sin asignaturas concretas en la matrícula, ve todas las del curso', async () => {
    const s = await setup();
    const res = await s.delegada.get(`/calendar?${RANGE}`);
    // La delegada ve también su nota "solo profesorado" porque la escribió ella.
    expect(titles(res)).toEqual([
      'Excursión',
      'Examen Prog',
      'Entrega BD',
      'Nota para todos',
      'Nota para profes',
    ]);
    // La delegada está en 1º con todas sus asignaturas: no ve las de 2º.
    expect((res.body as CalendarBody).subjects.map((x) => x.name)).toEqual(['BD', 'Programación']);
  });

  it('el profesorado ve todo lo de sus cursos, incluidas las notas "solo profesorado"', async () => {
    const s = await setup();
    const res = await s.profe.get(`/calendar?${RANGE}`);
    // Nombres de todas las asignaturas que aparecen, por orden alfabético.
    expect((res.body as CalendarBody).subjects.map((x) => x.name)).toEqual([
      'BD',
      'Despliegue',
      'Programación',
    ]);
    // Color estable por orden de creación dentro de su curso: en 1º Programación es la
    // primera y BD la segunda; Despliegue es la primera de 2º.
    expect(
      Object.fromEntries((res.body as CalendarBody).subjects.map((x) => [x.name, x.color])),
    ).toEqual({ BD: 1, Despliegue: 0, Programación: 0 });
    expect(titles(res)).toEqual([
      'Excursión',
      'Nota del profe',
      'Examen Prog',
      'Examen Despliegue',
      'Entrega BD',
      'Nota para todos',
      'Nota para profes',
    ]);
  });

  it('una nota del grupo oculta solo la ven el profesorado y quien la escribió', async () => {
    const s = await setup();
    await Entry.updateOne({ title: 'Nota para todos' }, { hidden: true });
    expect(titles(await s.alumno.get(`/calendar?${RANGE}`))).not.toContain('Nota para todos');
    expect(titles(await s.delegada.get(`/calendar?${RANGE}`))).toContain('Nota para todos');
    expect(titles(await s.profeBd.get(`/calendar?${RANGE}`))).toContain('Nota para todos');
  });

  it('filtra por curso, asignatura y tipo', async () => {
    const s = await setup();
    const byCourse = await s.profe.get(`/calendar?${RANGE}&courseId=${s.segundo.id}`);
    expect(titles(byCourse)).toEqual(['Examen Despliegue']);
    const bySubject = await s.delegada.get(`/calendar?${RANGE}&subjectId=${s.bd.id}`);
    expect(titles(bySubject)).toEqual(['Entrega BD']);
    const byType = await s.profe.get(`/calendar?${RANGE}&type=exam`);
    expect(titles(byType)).toEqual(['Examen Prog', 'Examen Despliegue']);
  });

  it('un curso ajeno → 404', async () => {
    const s = await setup();
    const res = await s.ajeno.get(`/calendar?${RANGE}&courseId=${s.primero.id}`);
    expect(res.status).toBe(404);
    expect(titles(await s.ajeno.get(`/calendar?${RANGE}`))).toEqual(['Examen Despliegue']);
  });

  it('incluye las entradas de varios días que se solapan con el rango', async () => {
    const s = await setup();
    await s.profe.post('/entries', {
      type: 'event',
      title: 'Semana cultural',
      date: '2026-10-28',
      endDate: '2026-11-02',
      courseId: s.primero.id,
    });
    expect(titles(await s.alumno.get(`/calendar?${RANGE}`))).toContain('Semana cultural');
  });

  it('las entradas borradas no aparecen', async () => {
    const s = await setup();
    await Entry.updateOne({ title: 'Excursión' }, { deletedAt: new Date() });
    expect(titles(await s.alumno.get(`/calendar?${RANGE}`))).not.toContain('Excursión');
  });

  it('rango de más de 92 días → 400 RANGE_TOO_LARGE; fechas mal escritas → 400', async () => {
    const s = await setup();
    const ok = await s.alumno.get('/calendar?from=2026-09-01&to=2026-12-01');
    expect(ok.status).toBe(200);
    const tooLarge = await s.alumno.get('/calendar?from=2026-09-01&to=2026-12-02');
    expect(tooLarge.status).toBe(400);
    expect(errorOf(tooLarge).code).toBe('RANGE_TOO_LARGE');
    for (const q of [
      'from=2026-11-30&to=2026-11-01',
      'from=2026-02-30&to=2026-03-01',
      'to=2026-11-30',
      `${RANGE}&type=otra`,
      `${RANGE}&courseId=x`,
    ]) {
      expect((await s.alumno.get(`/calendar?${q}`)).status, q).toBe(400);
    }
  });

  it('sin sesión → 401', async () => {
    expect((await (await clientFor(app)).get(`/calendar?${RANGE}`)).status).toBe(401);
  });
});
