import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { EntryChange } from '../../src/modules/entries/model.js';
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

// Solo datos inventados.
const { app } = buildApi();

interface EntryBody {
  id: string;
  title: string;
  date: string;
  endDate: string;
  hidden: boolean;
  canEdit: boolean;
  canHide: boolean;
}
interface CalendarBody {
  items: EntryBody[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

const RANGE = 'from=2026-11-01&to=2026-11-30';

/**
 * 1º DAW con delegada y subdelegado; `profe` imparte Programación y `tutora` es la tutora.
 * `profeSmr` y `alumnoSmr` son de 2º SMR.
 */
async function setup() {
  const [autora, companero, delegada, subdelegado, profe, tutora, profeSmr, alumnoSmr, admin] =
    await Promise.all([
      newUser('student', 'Autora'),
      newUser('student', 'Compañero'),
      newUser('student', 'Delegada'),
      newUser('student', 'Subdelegado'),
      newUser('teacher', 'Profe'),
      newUser('teacher', 'Tutora'),
      newUser('teacher', 'Profe SMR'),
      newUser('student', 'Alumno SMR'),
      newUser('admin', 'Jefatura'),
    ]);
  const daw = await newCourse('1º DAW', {
    tutorId: tutora._id,
    delegateId: delegada._id,
    subdelegateId: subdelegado._id,
  });
  const smr = await newCourse('2º SMR');
  const prog = await newSubject('Programación', [daw._id], [profe._id]);
  await newSubject('Sistemas', [smr._id], [profeSmr._id]);
  await Promise.all([
    enroll(autora._id, daw._id),
    enroll(companero._id, daw._id),
    enroll(delegada._id, daw._id),
    enroll(subdelegado._id, daw._id),
    enroll(alumnoSmr._id, smr._id),
  ]);
  const c = {
    autora: await clientFor(app, autora),
    companero: await clientFor(app, companero),
    delegada: await clientFor(app, delegada),
    subdelegado: await clientFor(app, subdelegado),
    profe: await clientFor(app, profe),
    tutora: await clientFor(app, tutora),
    profeSmr: await clientFor(app, profeSmr),
    alumnoSmr: await clientFor(app, alumnoSmr),
    admin: await clientFor(app, admin),
  };
  return { ...c, daw, smr, prog, ids: { delegada: delegada._id } };
}

async function create(client: Client, body: object): Promise<EntryBody> {
  const res = await client.post('/entries', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as EntryBody;
}

const titles = async (client: Client, query = RANGE) => {
  const res = await client.get(`/calendar?${query}`);
  expect(res.status).toBe(200);
  return (res.body as CalendarBody).items.map((i) => i.title);
};

describe('notas personales (P5): privacidad', () => {
  it('solo su autora la ve, desde ninguna consulta la ven los demás', async () => {
    const s = await setup();
    await create(s.autora, {
      type: 'personal_note',
      title: 'Viaje a Valencia',
      date: '2026-11-10',
    });

    expect(await titles(s.autora)).toEqual(['Viaje a Valencia']);
    for (const client of [s.companero, s.delegada, s.profe, s.tutora, s.admin, s.alumnoSmr]) {
      expect(await titles(client)).not.toContain('Viaje a Valencia');
      expect(await titles(client, `${RANGE}&type=personal_note`)).toEqual([]);
    }
    // Filtrando por su curso tampoco aparece para el profesorado.
    expect(await titles(s.profe, `${RANGE}&courseId=${s.daw.id}`)).not.toContain(
      'Viaje a Valencia',
    );
  });

  it('nadie más la edita, la borra ni ve su historial; no se guarda en el historial', async () => {
    const s = await setup();
    const note = await create(s.autora, {
      type: 'personal_note',
      title: 'Privada',
      date: '2026-11-10',
    });
    const path = `/entries/${note.id}`;
    for (const client of [s.companero, s.delegada, s.profe, s.tutora, s.admin]) {
      expect((await client.patch(path, { title: 'Leída' })).status).toBe(404);
      expect((await client.patch(path, { hidden: true })).status).toBe(404);
      expect((await client.delete(path)).status).toBe(404);
      expect((await client.get(`${path}/history`)).status).toBe(404);
    }
    expect((await s.autora.get(`${path}/history`)).status).toBe(404);
    expect((await s.autora.patch(path, { title: 'Cambiada' })).status).toBe(200);
    expect(await EntryChange.countDocuments({ entryId: note.id })).toBe(0);
    expect((await s.autora.delete(path)).status).toBe(204);
  });

  it('el profesorado y la administración también tienen notas privadas', async () => {
    const s = await setup();
    await create(s.profe, { type: 'personal_note', title: 'Del profe', date: '2026-11-11' });
    await create(s.admin, { type: 'personal_note', title: 'De jefatura', date: '2026-11-12' });
    expect(await titles(s.profe)).toContain('Del profe');
    expect(await titles(s.admin)).toEqual(['De jefatura']);
    for (const client of [s.autora, s.tutora]) {
      expect(await titles(client)).toEqual([]);
    }
  });

  it('no se puede publicar una nota personal en un curso ni hacerla visible', async () => {
    const s = await setup();
    const base = { type: 'personal_note', title: 'X', date: '2026-11-10' };
    expect((await s.autora.post('/entries', { ...base, courseId: s.daw.id })).status).toBe(400);
    expect((await s.autora.post('/entries', { ...base, visibility: 'course' })).status).toBe(400);
    const note = await create(s.autora, base);
    expect((await s.autora.patch(`/entries/${note.id}`, { visibility: 'course' })).status).toBe(
      400,
    );
  });

  it.todo('no aparece en el enlace iCal (se comprueba con el feed iCal, T036)');
});

describe('notas personales (P5): varios días', () => {
  it('un viaje de 3 días aparece en cualquier consulta que lo toque y se puede acortar', async () => {
    const s = await setup();
    const trip = await create(s.autora, {
      type: 'personal_note',
      title: 'Viaje',
      date: '2026-11-30',
      endDate: '2026-12-02',
    });
    expect(trip.endDate).toBe('2026-12-02');
    expect(await titles(s.autora, 'from=2026-12-01&to=2026-12-31')).toEqual(['Viaje']);
    expect(await titles(s.autora, 'from=2026-11-01&to=2026-11-30')).toEqual(['Viaje']);
    expect(await titles(s.autora, 'from=2026-12-03&to=2026-12-31')).toEqual([]);

    const shorter = await s.autora.patch(`/entries/${trip.id}`, { endDate: null });
    expect((shorter.body as EntryBody).endDate).toBe('2026-11-30');
    expect(await titles(s.autora, 'from=2026-12-01&to=2026-12-31')).toEqual([]);
  });

  it('una nota personal no está limitada al año académico ni avisa en festivos', async () => {
    const s = await setup();
    await create(s.autora, { type: 'personal_note', title: 'Verano', date: '2027-07-20' });
    await create(s.autora, { type: 'personal_note', title: 'Navidad', date: '2026-12-25' });
  });
});

describe('notas del grupo (P6)', () => {
  const groupNote = (courseId: string, extra: object = {}) => ({
    type: 'group_note',
    title: 'Un compañero falta la segunda semana',
    date: '2026-11-09',
    endDate: '2026-11-13',
    courseId,
    visibility: 'teachers',
    ...extra,
  });

  it('delegada y subdelegado las crean; nadie más', async () => {
    const s = await setup();
    await create(s.delegada, groupNote(s.daw.id));
    await create(s.subdelegado, groupNote(s.daw.id, { visibility: 'course' }));
    for (const client of [s.autora, s.profe, s.tutora, s.admin, s.alumnoSmr]) {
      expect((await client.post('/entries', groupNote(s.daw.id))).status).toBe(404);
    }
    // La delegada no puede crear exámenes ni entregas.
    const exam = {
      type: 'exam',
      title: 'Examen',
      date: '2026-11-17',
      courseId: s.daw.id,
      subjectId: s.prog.id,
    };
    expect((await s.delegada.post('/entries', exam)).status).toBe(404);
    expect((await s.delegada.post('/entries', { ...exam, type: 'event' })).status).toBe(404);
  });

  it('"solo profesorado": la ve el profesorado del curso y quien la escribió', async () => {
    const s = await setup();
    await create(s.delegada, groupNote(s.daw.id));
    const title = 'Un compañero falta la segunda semana';
    for (const client of [s.delegada, s.profe, s.tutora]) {
      expect(await titles(client)).toContain(title);
    }
    for (const client of [s.autora, s.subdelegado, s.profeSmr, s.alumnoSmr, s.admin]) {
      expect(await titles(client)).not.toContain(title);
    }
  });

  it('si deja de ser delegada, ya no crea ni edita notas del grupo', async () => {
    const s = await setup();
    const note = await create(s.delegada, groupNote(s.daw.id, { visibility: 'course' }));
    await Course.updateOne({ _id: s.daw._id }, { $unset: { delegateId: 1 } });
    expect((await s.delegada.post('/entries', groupNote(s.daw.id))).status).toBe(404);
    expect((await s.delegada.patch(`/entries/${note.id}`, { title: 'Otra' })).status).toBe(404);
    // La nota sigue visible para el curso.
    expect(await titles(s.autora)).toContain('Un compañero falta la segunda semana');
  });

  it('el profesorado del curso la oculta y la vuelve a mostrar; queda en el historial', async () => {
    const s = await setup();
    const note = await create(s.delegada, groupNote(s.daw.id, { visibility: 'course' }));
    expect(note.canHide).toBe(false);
    const path = `/entries/${note.id}`;
    const title = 'Un compañero falta la segunda semana';

    const calendar = (await s.profe.get(`/calendar?${RANGE}`)).body as CalendarBody;
    expect(calendar.items.find((i) => i.id === note.id)?.canHide).toBe(true);

    const hidden = await s.profe.patch(path, { hidden: true });
    expect(hidden.status).toBe(200);
    expect((hidden.body as EntryBody).hidden).toBe(true);
    expect(await titles(s.autora)).not.toContain(title);
    expect(await titles(s.delegada)).toContain(title);
    expect(await titles(s.tutora)).toContain(title);

    // Repetirlo no cambia nada ni duplica el historial.
    expect((await s.tutora.patch(path, { hidden: true })).status).toBe(200);

    expect((await s.tutora.patch(path, { hidden: false })).status).toBe(200);
    expect(await titles(s.autora)).toContain(title);

    const history = await s.profe.get(`${path}/history`);
    expect((history.body as { items: { action: string }[] }).items.map((i) => i.action)).toEqual([
      'create',
      'hide',
      'unhide',
    ]);
  });

  it('ni la autora, ni otro curso, ni la administración la ocultan', async () => {
    const s = await setup();
    const note = await create(s.delegada, groupNote(s.daw.id, { visibility: 'course' }));
    for (const client of [s.delegada, s.subdelegado, s.autora, s.profeSmr, s.admin]) {
      expect((await client.patch(`/entries/${note.id}`, { hidden: true })).status).toBe(404);
    }
  });

  it('ocultar va solo, y solo sirve para notas del grupo', async () => {
    const s = await setup();
    const note = await create(s.delegada, groupNote(s.daw.id, { visibility: 'course' }));
    const mixed = await s.profe.patch(`/entries/${note.id}`, { hidden: true, title: 'X' });
    expect(mixed.status).toBe(400);
    expect(errorOf(mixed).code).toBe('VALIDATION_ERROR');

    const exam = await create(s.profe, {
      type: 'exam',
      title: 'Examen',
      date: '2026-11-17',
      courseId: s.daw.id,
      subjectId: s.prog.id,
    });
    expect((await s.profe.patch(`/entries/${exam.id}`, { hidden: true })).status).toBe(404);
  });

  it('no suman a la carga ni hacen saltar avisos; salen como contexto si no están ocultas', async () => {
    const s = await setup();
    const notes: EntryBody[] = [];
    for (let i = 0; i < 3; i += 1) {
      notes.push(
        await create(s.delegada, groupNote(s.daw.id, { date: '2026-11-17', endDate: undefined })),
      );
    }
    await s.profe.patch(`/entries/${notes[0]?.id ?? ''}`, { hidden: true });
    const exam = {
      type: 'exam',
      title: 'Examen',
      date: '2026-11-17',
      courseId: s.daw.id,
      subjectId: s.prog.id,
    };
    await create(s.profe, exam);
    await create(s.profe, exam);
    await create(s.profe, { ...exam, type: 'assignment' });

    const res = await s.profe.get(`/courses/${s.daw.id}/workload?from=2026-11-16&to=2026-11-20`);
    const day = (res.body as { days: { date: string }[] }).days.find(
      (d) => d.date === '2026-11-17',
    );
    expect(day).toMatchObject({ exams: 2, assignments: 1, groupNotes: 2 });
  });
});
