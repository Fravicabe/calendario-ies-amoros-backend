import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Entry, EntryChange } from '../../src/modules/entries/model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, enroll, newCourse, newSubject, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// P9: jefatura de estudios como permiso de un profesor. Solo datos inventados.
const { app } = buildApi();

interface TeacherBody {
  id: string;
  headOfStudies: boolean;
}
interface CalendarBody {
  items: { id: string; title: string; courseId?: string; canEdit: boolean }[];
  subjects: { id: string; name: string }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/**
 * Dos cursos: `profe` imparte Programación en 1º DAW y `otra` imparte Sistemas en 1º SMR.
 * `jefa` es profesora sin asignaturas; la administración le da o quita la jefatura.
 */
async function setup() {
  const [admin, jefa, profe, otra, alumno] = await Promise.all([
    newUser('admin', 'Administración'),
    newUser('teacher', 'Jefa de estudios'),
    newUser('teacher', 'Profe Programación'),
    newUser('teacher', 'Profe Sistemas'),
    newUser('student', 'Alumno'),
  ]);
  const daw = await newCourse('1º DAW');
  const smr = await newCourse('1º SMR', { cycle: 'SMR', level: 'medio' });
  const prog = await newSubject('Programación', [daw._id], [profe._id]);
  const sis = await newSubject('Sistemas', [smr._id], [otra._id]);
  await enroll(alumno._id, daw._id);
  return {
    jefa,
    daw,
    smr,
    prog,
    sis,
    admin: await clientFor(app, admin),
    jefaClient: await clientFor(app, jefa),
    profe: await clientFor(app, profe),
    otra: await clientFor(app, otra),
    alumno: await clientFor(app, alumno),
  };
}

const grantPath = (id: string) => `/teachers/${id}/head-of-studies`;

const exam = (courseId: string, subjectId: string, title = 'Examen tema 3') => ({
  type: 'exam',
  title,
  date: '2026-11-17',
  courseId,
  subjectId,
});

describe('dar y quitar la jefatura', () => {
  it('solo la administración la da y la quita; queda quién y cuándo', async () => {
    const s = await setup();
    const id = s.jefa._id.toString();

    expect((await s.profe.put(grantPath(id))).status).toBe(403);
    const granted = await s.admin.put(grantPath(id));
    expect(granted.status).toBe(200);
    expect(granted.body as TeacherBody).toMatchObject({ id, headOfStudies: true });
    const stored = await User.findById(s.jefa._id).lean();
    expect(stored?.headOfStudies?.grantedAt).toBeInstanceOf(Date);

    // Con jefatura tampoco puede darse ni quitarse el permiso a sí misma ni a otros.
    expect((await s.jefaClient.delete(grantPath(id))).status).toBe(403);
    expect((await s.jefaClient.get('/admins')).status).toBe(403);

    const me = await s.jefaClient.get('/auth/me');
    expect((me.body as { user: { headOfStudies: boolean } }).user.headOfStudies).toBe(true);

    const removed = await s.admin.delete(grantPath(id));
    expect(removed.body as TeacherBody).toMatchObject({ headOfStudies: false });
    // Efecto inmediato: en la siguiente petición ya no usa el panel.
    expect((await s.jefaClient.get('/settings')).status).toBe(403);
  });

  it('puede haber varias personas con jefatura; nunca alumnado ni administración', async () => {
    const s = await setup();
    const otra = await User.findOne({ name: 'Profe Sistemas' }).lean();
    for (const teacher of [s.jefa, otra]) {
      expect((await s.admin.put(grantPath(String(teacher?._id)))).status).toBe(200);
    }
    const list = await s.admin.get('/teachers');
    const flagged = (list.body as { items: TeacherBody[] }).items.filter((t) => t.headOfStudies);
    expect(flagged).toHaveLength(2);

    const alumno = await User.findOne({ role: 'student' }).lean();
    expect((await s.admin.put(grantPath(String(alumno?._id)))).status).toBe(404);
    expect((await s.admin.put(grantPath('665f1c2a9b1e8a0012345678'))).status).toBe(404);
  });
});

describe('qué puede hacer la jefatura', () => {
  async function withHead() {
    const s = await setup();
    await s.admin.put(grantPath(s.jefa._id.toString()));
    return s;
  }

  it('usa el panel: límites y estadísticas', async () => {
    const s = await withHead();
    expect((await s.jefaClient.get('/settings')).status).toBe(200);
    expect((await s.jefaClient.get('/teachers')).status).toBe(200);
  });

  it('ve todos los cursos y filtra por curso y asignatura', async () => {
    const s = await withHead();
    await s.profe.post('/entries', exam(s.daw.id, s.prog.id, 'Examen de Programación'));
    await s.otra.post('/entries', exam(s.smr.id, s.sis.id, 'Examen de Sistemas'));

    const range = 'from=2026-11-01&to=2026-11-30';
    const all = (await s.jefaClient.get(`/calendar?${range}`)).body as CalendarBody;
    expect(all.items.map((e) => e.title).sort()).toEqual([
      'Examen de Programación',
      'Examen de Sistemas',
    ]);

    const daw = (await s.jefaClient.get(`/calendar?${range}&courseId=${s.daw.id}`))
      .body as CalendarBody;
    expect(daw.items.map((e) => e.title)).toEqual(['Examen de Programación']);

    const sis = (await s.jefaClient.get(`/calendar?${range}&subjectId=${s.sis.id}`))
      .body as CalendarBody;
    expect(sis.items.map((e) => e.title)).toEqual(['Examen de Sistemas']);

    // Sin jefatura, la misma profesora no ve nada (no imparte en ningún curso).
    await s.admin.delete(grantPath(s.jefa._id.toString()));
    const none = (await s.jefaClient.get(`/calendar?${range}`)).body as CalendarBody;
    expect(none.items).toEqual([]);
  });

  it('publica en cualquier curso, pero solo asignaturas de ese curso', async () => {
    const s = await withHead();
    expect((await s.jefaClient.post('/entries', exam(s.daw.id, s.prog.id))).status).toBe(201);
    const wrong = await s.jefaClient.post('/entries', exam(s.daw.id, s.sis.id));
    expect(wrong.status).toBe(400);
  });

  it('corrige y borra exámenes de otro profesor, y queda en el historial', async () => {
    const s = await withHead();
    const created = await s.profe.post('/entries', exam(s.daw.id, s.prog.id));
    const id = (created.body as { id: string }).id;

    const fixed = await s.jefaClient.patch(`/entries/${id}`, { date: '2026-11-18' });
    expect(fixed.status).toBe(200);
    const changes = await EntryChange.find({ entryId: id }).sort({ _id: 1 }).lean();
    expect(changes.at(-1)?.actorId.toString()).toBe(s.jefa._id.toString());

    expect((await s.jefaClient.delete(`/entries/${id}`)).status).toBe(204);
    expect((await Entry.findById(id).lean())?.deletedAt).toBeInstanceOf(Date);
  });

  it('nunca ve las notas personales del alumnado', async () => {
    const s = await withHead();
    await s.alumno.post('/entries', {
      type: 'personal_note',
      title: 'Repasar',
      date: '2026-11-17',
    });
    const all = (await s.jefaClient.get('/calendar?from=2026-11-01&to=2026-11-30'))
      .body as CalendarBody;
    expect(all.items).toEqual([]);
  });
});
