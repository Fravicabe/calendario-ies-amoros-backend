import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { EntryChange } from '../../src/modules/entries/model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, enroll, newCourse, newSubject, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// El tutor deja al delegado y al subdelegado publicar exámenes y entregas del curso, de
// cualquier asignatura. Solo datos inventados.
const { app } = buildApi();

interface MeBody {
  courses: {
    id: string;
    delegatesCanPublish: boolean;
    delegateSubjects: { id: string; name: string }[];
  }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/**
 * 1º DAW: `tutora` es la tutora; `profe` imparte Programación y `otro` BD. `jefe` tiene la
 * jefatura de estudios e imparte Despliegue en 1º DAW. Delegada, subdelegado y un alumno.
 */
async function setup() {
  const [tutora, profe, otro, jefe, delegada, subdelegado, alumno] = await Promise.all([
    newUser('teacher', 'Tutora DAW'),
    newUser('teacher', 'Profe Programación'),
    newUser('teacher', 'Profe BD'),
    newUser('teacher', 'Jefe de estudios'),
    newUser('student', 'Delegada'),
    newUser('student', 'Subdelegado'),
    newUser('student', 'Alumno'),
  ]);
  await User.updateOne(
    { _id: jefe._id },
    { $set: { headOfStudies: { grantedBy: tutora._id, grantedAt: new Date() } } },
  );
  const course = await newCourse('1º DAW', {
    tutorId: tutora._id,
    delegateId: delegada._id,
    subdelegateId: subdelegado._id,
  });
  const other = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [course._id], [profe._id]);
  const bd = await newSubject('BD', [course._id], [otro._id]);
  await newSubject('Despliegue', [course._id], [jefe._id]);
  const ajena = await newSubject('Diseño', [other._id], [profe._id]);
  await Promise.all([delegada, subdelegado, alumno].map((s) => enroll(s._id, course._id)));
  return {
    course,
    prog,
    bd,
    ajena,
    delegada,
    tutoraId: tutora._id.toString(),
    tutora: await clientFor(app, tutora),
    profe: await clientFor(app, profe),
    otro: await clientFor(app, otro),
    jefe: await clientFor(app, jefe),
    delegadaClient: await clientFor(app, delegada),
    subdelegado: await clientFor(app, subdelegado),
    alumno: await clientFor(app, alumno),
  };
}

const permit = (courseId: string) => `/courses/${courseId}/delegates-publish`;

const exam = (courseId: string, subjectId: string) => ({
  type: 'exam',
  title: 'Examen tema 3',
  date: '2026-11-17',
  courseId,
  subjectId,
});

const myCourse = async (client: Awaited<ReturnType<typeof clientFor>>) =>
  ((await client.get('/auth/me')).body as MeBody).courses[0];

describe('permiso del delegado para publicar (lo da el tutor)', () => {
  it('solo la tutoría lo da y lo quita; ni el profesorado ni la jefatura', async () => {
    const s = await setup();
    for (const client of [s.profe, s.otro, s.jefe, s.delegadaClient, s.alumno]) {
      expect((await client.put(permit(s.course.id))).status).toBe(404);
    }

    const granted = await s.tutora.put(permit(s.course.id));
    expect(granted.status).toBe(200);
    expect(granted.body).toEqual({ delegatesCanPublish: true });
    // Repetirlo no cambia nada.
    expect((await s.tutora.put(permit(s.course.id))).body).toEqual({ delegatesCanPublish: true });
    const stored = await Course.findById(s.course._id).lean();
    expect(stored?.delegatesPublish?.grantedBy.toString()).toBe(s.tutoraId);

    expect((await s.profe.delete(permit(s.course.id))).status).toBe(404);
    expect((await s.tutora.delete(permit(s.course.id))).body).toEqual({
      delegatesCanPublish: false,
    });
    expect((await Course.findById(s.course._id).lean())?.delegatesPublish).toBeNull();
  });

  it('la sesión dice si hay permiso y, a la delegada, todas las asignaturas del curso', async () => {
    const s = await setup();
    expect(await myCourse(s.delegadaClient)).toMatchObject({
      delegatesCanPublish: false,
      delegateSubjects: [],
    });
    await s.tutora.put(permit(s.course.id));

    const names = ['BD', 'Despliegue', 'Programación'];
    for (const client of [s.delegadaClient, s.subdelegado]) {
      const course = await myCourse(client);
      expect(course?.delegatesCanPublish).toBe(true);
      expect(course?.delegateSubjects.map((x) => x.name)).toEqual(names);
    }
    // El profesorado ve si está dado, pero no necesita la lista.
    expect(await myCourse(s.tutora)).toMatchObject({
      delegatesCanPublish: true,
      delegateSubjects: [],
    });
    // El resto del alumnado no lo ve.
    expect(await myCourse(s.alumno)).toMatchObject({
      delegatesCanPublish: false,
      delegateSubjects: [],
    });
  });

  it('con permiso publican delegada y subdelegado en cualquier asignatura del curso', async () => {
    const s = await setup();
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      404,
    );
    await s.tutora.put(permit(s.course.id));

    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      201,
    );
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.bd.id))).status).toBe(201);
    const assignment = { ...exam(s.course.id, s.prog.id), type: 'assignment' };
    expect((await s.subdelegado.post('/entries', assignment)).status).toBe(201);
    // Una asignatura que no es del curso, no.
    expect(
      (await s.delegadaClient.post('/entries', exam(s.course.id, s.ajena.id))).body,
    ).toMatchObject({ error: { code: 'INVALID_SUBJECT' } });
    // Ni el resto del alumnado, ni eventos.
    expect((await s.alumno.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(404);
    const event = { type: 'event', title: 'Charla', date: '2026-11-18', courseId: s.course.id };
    expect((await s.delegadaClient.post('/entries', event)).status).toBe(404);
  });

  it('el profesor corrige lo que publicó la delegada; al quitar el permiso, ella ya no', async () => {
    const s = await setup();
    await s.tutora.put(permit(s.course.id));
    const created = await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id));
    const id = (created.body as { id: string }).id;

    expect((await s.profe.patch(`/entries/${id}`, { title: 'Examen tema 4' })).status).toBe(200);
    const last = await EntryChange.findOne({ entryId: id }).sort({ _id: -1 }).lean();
    expect(last?.actorId.toString()).not.toBe(s.delegada._id.toString());
    // Otro profesor que no imparte la asignatura, no.
    expect((await s.otro.patch(`/entries/${id}`, { title: 'Otro' })).status).toBe(404);

    await s.tutora.delete(permit(s.course.id));
    expect((await s.delegadaClient.patch(`/entries/${id}`, { title: 'Mío' })).status).toBe(404);
    // Lo publicado se queda.
    const calendar = await s.alumno.get('/calendar?from=2026-11-01&to=2026-11-30');
    expect((calendar.body as { items: { title: string }[] }).items.map((e) => e.title)).toEqual([
      'Examen tema 4',
    ]);
  });

  it('en un curso archivado no se cambia', async () => {
    const s = await setup();
    await Course.updateOne({ _id: s.course._id }, { $set: { archived: true } });
    const res = await s.tutora.put(permit(s.course.id));
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ error: { code: 'COURSE_ARCHIVED' } });
  });
});

describe('cambiar el tipo de lo que publicó la delegada', () => {
  it('ella cambia examen ↔ entrega pero no a evento; el profesor tampoco lo hace evento', async () => {
    const s = await setup();
    await s.tutora.put(permit(s.course.id));
    const created = await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id));
    const path = `/entries/${(created.body as { id: string }).id}`;

    expect((await s.delegadaClient.patch(path, { type: 'assignment' })).status).toBe(200);
    expect((await s.delegadaClient.patch(path, { type: 'event' })).status).toBe(404);
    expect((await s.profe.patch(path, { type: 'exam' })).status).toBe(200);
    // Un evento de otra persona solo lo corrige la jefatura: el profesor no lo convierte.
    expect((await s.profe.patch(path, { type: 'event' })).status).toBe(404);
  });
});

describe('cursos guardados antes del permiso del tutor', () => {
  it('sin el campo, o con el antiguo permiso por asignatura, no hay permiso', async () => {
    const s = await setup();
    // Como en producción: cursos de antes del campo, o con el permiso por asignatura de antes.
    await Course.collection.updateMany(
      {},
      {
        $unset: { delegatesPublish: '' },
        $set: { delegateSubjects: [{ subjectId: s.prog._id, grantedAt: new Date() }] },
      },
    );

    for (const client of [s.tutora, s.delegadaClient, s.alumno]) {
      const me = await client.get('/auth/me');
      expect(me.status).toBe(200);
      expect((me.body as MeBody).courses[0]).toMatchObject({
        delegatesCanPublish: false,
        delegateSubjects: [],
      });
    }
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      404,
    );
    expect((await s.tutora.put(permit(s.course.id))).status).toBe(200);
    expect((await s.delegadaClient.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(
      201,
    );
  });
});
