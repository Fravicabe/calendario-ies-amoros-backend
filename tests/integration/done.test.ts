import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { EntryDone } from '../../src/modules/entries/done-model.js';
import { Entry, EntryChange } from '../../src/modules/entries/model.js';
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

interface EntryBody {
  id: string;
  done: boolean;
}
interface CalendarBody {
  items: { id: string; title: string; done: boolean }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    RateLimit.syncIndexes(),
    EntryDone.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

const TODAY = new Date().toISOString().slice(0, 10);

async function setup() {
  const [profe, ana, beto, otra] = await Promise.all([
    newUser('teacher', 'Profe'),
    newUser('student', 'Ana'),
    newUser('student', 'Beto'),
    newUser('student', 'De otro curso'),
  ]);
  const primero = await newCourse('1º DAW');
  const segundo = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [primero._id], [profe._id]);
  await Promise.all([
    enroll(ana._id, primero._id),
    enroll(beto._id, primero._id),
    enroll(otra._id, segundo._id),
  ]);
  const base = {
    date: TODAY,
    endDate: TODAY,
    courseId: primero._id,
    subjectId: prog._id,
    authorId: profe._id,
    visibility: 'course',
  };
  const [entrega, examen] = await Entry.insertMany([
    { ...base, type: 'assignment', title: 'Práctica 1' },
    { ...base, type: 'exam', title: 'Examen 1' },
  ]);
  return {
    profe: await clientFor(app, profe),
    ana: await clientFor(app, ana),
    beto: await clientFor(app, beto),
    otra: await clientFor(app, otra),
    entrega: String(entrega?._id),
    examen: String(examen?._id),
  };
}

const range = `from=${TODAY}&to=${TODAY}`;
const doneOf = (res: { body: unknown }, title: string) =>
  (res.body as CalendarBody).items.find((i) => i.title === title)?.done;

describe('entrega hecha (privado)', () => {
  it('cada alumno marca la suya y nadie más la ve', async () => {
    const s = await setup();
    const put = await s.ana.put(`/entries/${s.entrega}/done`);
    expect(put.status).toBe(200);
    expect((put.body as EntryBody).done).toBe(true);

    expect(doneOf(await s.ana.get(`/calendar?${range}`), 'Práctica 1')).toBe(true);
    expect(doneOf(await s.beto.get(`/calendar?${range}`), 'Práctica 1')).toBe(false);
    expect(doneOf(await s.profe.get(`/calendar?${range}`), 'Práctica 1')).toBe(false);
    // También en la búsqueda.
    const found = await s.ana.get('/calendar/search?q=pr%C3%A1ctica');
    expect(doneOf(found, 'Práctica 1')).toBe(true);
  });

  it('repetir la petición no cambia nada y se puede quitar', async () => {
    const s = await setup();
    await s.ana.put(`/entries/${s.entrega}/done`);
    const again = await s.ana.put(`/entries/${s.entrega}/done`);
    expect((again.body as EntryBody).done).toBe(true);
    expect(await EntryDone.countDocuments()).toBe(1);

    const removed = await s.ana.delete(`/entries/${s.entrega}/done`);
    expect(removed.status).toBe(200);
    expect((removed.body as EntryBody).done).toBe(false);
    expect(await EntryDone.countDocuments()).toBe(0);
    // Quitar una marca que no existe tampoco falla.
    expect((await s.ana.delete(`/entries/${s.entrega}/done`)).status).toBe(200);
  });

  it('no toca la entrada ni su historial', async () => {
    const s = await setup();
    const before = await Entry.findById(s.entrega).lean();
    await s.ana.put(`/entries/${s.entrega}/done`);
    const after = await Entry.findById(s.entrega).lean();
    expect(after?.updatedAt).toEqual(before?.updatedAt);
    expect(await EntryChange.countDocuments()).toBe(0);
  });

  it('solo entregas, y solo las que la persona puede ver', async () => {
    const s = await setup();
    const exam = await s.ana.put(`/entries/${s.examen}/done`);
    expect(exam.status).toBe(400);
    expect(errorOf(exam).code).toBe('VALIDATION_ERROR');
    // De otro curso: 404, como si no existiera.
    expect((await s.otra.put(`/entries/${s.entrega}/done`)).status).toBe(404);
    expect((await s.otra.delete(`/entries/${s.entrega}/done`)).status).toBe(404);
    expect((await (await clientFor(app)).put(`/entries/${s.entrega}/done`)).status).toBe(401);
    expect(await EntryDone.countDocuments()).toBe(0);
  });

  it('una entrega borrada ya no se puede marcar', async () => {
    const s = await setup();
    await Entry.updateOne({ _id: s.entrega }, { deletedAt: new Date() });
    expect((await s.ana.put(`/entries/${s.entrega}/done`)).status).toBe(404);
  });

  it('al editar la entrada, la respuesta sigue mostrando la marca de quien edita', async () => {
    const s = await setup();
    await s.profe.put(`/entries/${s.entrega}/done`);
    const patch = await s.profe.patch(`/entries/${s.entrega}`, { title: 'Práctica 1 (v2)' });
    expect(patch.status, JSON.stringify(patch.body)).toBe(200);
    expect((patch.body as EntryBody).done).toBe(true);
  });
});
