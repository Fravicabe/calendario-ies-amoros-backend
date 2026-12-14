import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { EntryChange } from '../../src/modules/entries/model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, enroll, newCourse, newSubject, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// El profesorado deja al delegado publicar exámenes y entregas de su asignatura.
// Solo datos inventados.
const { app } = buildApi();

interface MeBody {
  courses: { id: string; delegateSubjects: { id: string; name: string }[] }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/** 1º DAW: `profe` imparte Programación y `otro` BD. Delegada, subdelegado y un alumno. */
async function setup() {
  const [profe, otro, delegada, subdelegado, alumno] = await Promise.all([
    newUser('teacher', 'Profe Programación'),
    newUser('teacher', 'Profe BD'),
    newUser('student', 'Delegada'),
    newUser('student', 'Subdelegado'),
    newUser('student', 'Alumno'),
  ]);
  const course = await newCourse('1º DAW', {
    delegateId: delegada._id,
    subdelegateId: subdelegado._id,
  });
  const other = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [course._id], [profe._id]);
  const bd = await newSubject('BD', [course._id], [otro._id]);
  const ajena = await newSubject('Despliegue', [other._id], [profe._id]);
  await Promise.all([delegada, subdelegado, alumno].map((s) => enroll(s._id, course._id)));
  return {
    course,
    prog,
    bd,
    ajena,
    delegada,
    profe: await clientFor(app, profe),
    otro: await clientFor(app, otro),
    delegadaClient: await clientFor(app, delegada),
    subdelegado: await clientFor(app, subdelegado),
    alumno: await clientFor(app, alumno),
  };
}

const permit = (courseId: string, subjectId: string) =>
  `/courses/${courseId}/delegate-subjects/${subjectId}`;

const exam = (courseId: string, subjectId: string) => ({
  type: 'exam',
  title: 'Examen tema 3',
  date: '2026-11-17',
  courseId,
  subjectId,
});

describe('permiso del delegado por asignatura', () => {
  it('solo quien imparte la asignatura lo da y lo quita', async () => {
    const s = await setup();
    expect((await s.otro.put(permit(s.course.id, s.prog.id))).status).toBe(404);
    expect((await s.delegadaClient.put(permit(s.course.id, s.prog.id))).status).toBe(404);
    // Despliegue no se imparte en 1º DAW.
    expect((await s.profe.put(permit(s.course.id, s.ajena.id))).status).toBe(404);

    const granted = await s.profe.put(permit(s.course.id, s.prog.id));
    expect(granted.status).toBe(200);
    expect(granted.body).toEqual({ subjectIds: [s.prog.id] });
    // Repetirlo no lo duplica.
    expect((await s.profe.put(permit(s.course.id, s.prog.id))).body).toEqual({
      subjectIds: [s.prog.id],
    });

    const me = (await s.delegadaClient.get('/auth/me')).body as MeBody;
    expect(me.courses[0]?.delegateSubjects).toEqual([{ id: s.prog.id, name: 'Programación' }]);
    // El resto del alumnado no lo ve.
    const other = (await s.alumno.get('/auth/me')).body as MeBody;
    expect(other.courses[0]?.delegateSubjects).toEqual([]);

    expect((await s.profe.delete(permit(s.course.id, s.prog.id))).body).toEqual({
      subjectIds: [],
    });
  });

  it('con permiso publican delegada y subdelegado; solo en esa asignatura', async () => {
    const s = await setup();
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      404,
    );
    await s.profe.put(permit(s.course.id, s.prog.id));

    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      201,
    );
    const assignment = { ...exam(s.course.id, s.prog.id), type: 'assignment' };
    expect((await s.subdelegado.post('/entries', assignment)).status).toBe(201);
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.bd.id))).status).toBe(404);
    expect((await s.alumno.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(404);
    const event = { type: 'event', title: 'Charla', date: '2026-11-18', courseId: s.course.id };
    expect((await s.delegadaClient.post('/entries', event)).status).toBe(404);
  });

  it('el profesor corrige lo que publicó la delegada; al quitar el permiso, ella ya no', async () => {
    const s = await setup();
    await s.profe.put(permit(s.course.id, s.prog.id));
    const created = await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id));
    const id = (created.body as { id: string }).id;

    expect((await s.profe.patch(`/entries/${id}`, { title: 'Examen tema 4' })).status).toBe(200);
    const last = await EntryChange.findOne({ entryId: id }).sort({ _id: -1 }).lean();
    expect(last?.actorId.toString()).not.toBe(s.delegada._id.toString());
    // Otro profesor que no imparte la asignatura, no.
    expect((await s.otro.patch(`/entries/${id}`, { title: 'Otro' })).status).toBe(404);

    await s.profe.delete(permit(s.course.id, s.prog.id));
    expect((await s.delegadaClient.patch(`/entries/${id}`, { title: 'Mío' })).status).toBe(404);
    // Lo publicado se queda.
    const calendar = await s.alumno.get('/calendar?from=2026-11-01&to=2026-11-30');
    expect((calendar.body as { items: { title: string }[] }).items.map((e) => e.title)).toEqual([
      'Examen tema 4',
    ]);
  });
});

describe('cambiar el tipo de lo que publicó la delegada', () => {
  it('ella cambia examen ↔ entrega pero no a evento; el profesor tampoco lo hace evento', async () => {
    const s = await setup();
    await s.profe.put(permit(s.course.id, s.prog.id));
    const created = await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id));
    const path = `/entries/${(created.body as { id: string }).id}`;

    expect((await s.delegadaClient.patch(path, { type: 'assignment' })).status).toBe(200);
    expect((await s.delegadaClient.patch(path, { type: 'event' })).status).toBe(404);
    expect((await s.profe.patch(path, { type: 'exam' })).status).toBe(200);
    // Un evento de otra persona solo lo corrige la jefatura: el profesor no lo convierte.
    expect((await s.profe.patch(path, { type: 'event' })).status).toBe(404);
  });
});

describe('cursos guardados antes del permiso del delegado', () => {
  it('sin el campo delegateSubjects, la sesión y la publicación funcionan', async () => {
    const s = await setup();
    // Como en producción: el curso existía antes de añadir el campo.
    await Course.collection.updateMany({}, { $unset: { delegateSubjects: '' } });

    for (const client of [s.profe, s.delegadaClient, s.alumno]) {
      const me = await client.get('/auth/me');
      expect(me.status).toBe(200);
      expect((me.body as MeBody).courses[0]?.delegateSubjects).toEqual([]);
    }
    // Sin permiso, la delegada no publica; con él, sí.
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      404,
    );
    expect((await s.profe.put(permit(s.course.id, s.prog.id))).status).toBe(200);
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      201,
    );
  });
});
