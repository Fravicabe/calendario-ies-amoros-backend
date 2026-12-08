import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { LegacyItemResponse } from '../../src/modules/legacy/schemas.js';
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

// Legado: quien gestiona registra un objeto que le han dado en persona. Datos inventados.
const { app } = buildApi();

interface World {
  daw2: Types.ObjectId;
  smr: Types.ObjectId;
  ipe: Types.ObjectId;
  alumnaId: Types.ObjectId;
  otroId: Types.ObjectId;
  alumna: Client;
  profe: Client;
  tutorDaw2: Client;
  tutorSmr: Client;
  admin: Client;
}

let w: World;

beforeAll(startTestDb, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  const [alumna, otro, profe, tutorDaw, tutorSmr, admin] = await Promise.all([
    newUser('student', 'Alumna Donante'),
    newUser('student', 'Alumno de SMR'),
    newUser('teacher', 'Profe Sin Tutoría'),
    newUser('teacher', 'Tutora DAW'),
    newUser('teacher', 'Tutor SMR'),
    newUser('admin'),
  ]);
  const [daw2, smr, daw1] = await Promise.all([
    newCourse('2º DAW', { tutorId: tutorDaw._id }),
    newCourse('1º SMR', { cycle: 'SMR', level: 'medio', tutorId: tutorSmr._id }),
    newCourse('1º DAW'),
  ]);
  const [ipe] = await Promise.all([
    newSubject('IPE II', [daw2._id], [profe._id]),
    newSubject('Bases de Datos', [daw1._id], [profe._id]),
  ]);
  await Promise.all([enroll(alumna._id, daw2._id), enroll(otro._id, smr._id)]);
  w = {
    daw2: daw2._id,
    smr: smr._id,
    ipe: ipe._id,
    alumnaId: alumna._id,
    otroId: otro._id,
    alumna: await clientFor(app, alumna),
    profe: await clientFor(app, profe),
    tutorDaw2: await clientFor(app, tutorDaw),
    tutorSmr: await clientFor(app, tutorSmr),
    admin: await clientFor(app, admin),
  };
});

const body = (extra: Record<string, unknown> = {}) => ({
  name: 'Libro de IPE II',
  kind: 'loan',
  condition: 'good',
  subjectId: w.ipe.toString(),
  courseId: w.daw2.toString(),
  donorId: w.alumnaId.toString(),
  location: 'Biblioteca',
  noPeopleDeclared: true,
  ...extra,
});

describe('registrar un objeto entregado en persona', () => {
  it('la tutoría lo registra a nombre de un alumno: disponible al momento y con su promoción', async () => {
    const res = await w.tutorDaw2.post(
      '/legacy/items/register',
      body({ estimatedValueCents: 1800 }),
    );
    expect(res.status).toBe(201);
    const item = res.body as LegacyItemResponse;
    expect(item).toMatchObject({
      status: 'available',
      location: 'Biblioteca',
      promotion: { courseName: '2º DAW' },
      donor: { name: 'Alumna Donante' },
      estimatedValueCents: 1800,
    });
    expect(item.history?.map((h) => [h.action, h.by.name])).toEqual([['registered', 'Tutora DAW']]);

    // Para la donante es suyo: no puede pedirlo y le aparece en sus cosas.
    const mine = await w.alumna.get(`/legacy/items/${item.id}`);
    expect(mine.body).toMatchObject({ mine: true });
    expect(mine.body).not.toHaveProperty('donor');
    const ask = await w.alumna.post(`/legacy/items/${item.id}/requests`, { reason: 'Lo quiero' });
    expect(errorOf(ask).code).toBe('OWN_ITEM');
  });

  it('sin donante: no hay promoción ni cuenta para el ranking', async () => {
    const res = await w.admin.post('/legacy/items/register', body({ donorId: null }));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ promotion: null, donor: null, mine: false });

    const seen = await w.alumna.get(`/legacy/items/${(res.body as LegacyItemResponse).id}`);
    expect(seen.body).toMatchObject({ promotion: null, mine: false });
    const ranking = await w.alumna.get('/legacy/ranking');
    expect(ranking.body).toEqual({ items: [] });
  });

  it('el donante tiene que estar matriculado en ese curso', async () => {
    const res = await w.admin.post(
      '/legacy/items/register',
      body({ donorId: w.otroId.toString() }),
    );
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_DONOR');
  });

  it('la asignatura tiene que impartirse en ese curso, y la ubicación es obligatoria', async () => {
    const wrong = await w.admin.post(
      '/legacy/items/register',
      body({ courseId: w.smr.toString() }),
    );
    expect(errorOf(wrong).code).toBe('INVALID_SUBJECT');
    const { location: _omit, ...noLocation } = body();
    expect((await w.admin.post('/legacy/items/register', noLocation)).status).toBe(400);
  });

  it('solo quien gestiona: ni el alumnado, ni el profesorado sin tutoría, ni otra tutoría', async () => {
    for (const client of [w.alumna, w.profe, w.tutorSmr]) {
      const res = await client.post('/legacy/items/register', body());
      expect(res.status).toBe(403);
    }
  });
});

describe('opciones para registrar', () => {
  it('la administración ve todos los cursos con sus asignaturas; la tutoría, solo los suyos', async () => {
    const all = await w.admin.get('/legacy/register/courses');
    const names = (all.body as { items: { name: string; subjects: { name: string }[] }[] }).items;
    expect(names.map((c) => c.name).sort()).toEqual(['1º DAW', '1º SMR', '2º DAW']);
    expect(names.find((c) => c.name === '2º DAW')?.subjects.map((s) => s.name)).toEqual(['IPE II']);

    const tutor = await w.tutorDaw2.get('/legacy/register/courses');
    expect((tutor.body as { items: { name: string }[] }).items.map((c) => c.name)).toEqual([
      '2º DAW',
    ]);
    expect((await w.profe.get('/legacy/register/courses')).status).toBe(403);
    expect((await w.alumna.get('/legacy/register/courses')).status).toBe(403);
  });

  it('el alumnado de un curso, solo para quien gestiona ese curso', async () => {
    const path = `/legacy/register/courses/${w.daw2.toString()}/students`;
    expect((await w.tutorDaw2.get(path)).body).toEqual({
      items: [{ id: w.alumnaId.toString(), name: 'Alumna Donante' }],
    });
    expect((await w.tutorSmr.get(path)).status).toBe(403);
    expect((await w.alumna.get(path)).status).toBe(403);
  });
});
