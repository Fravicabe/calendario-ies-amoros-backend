import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { addDays, madridDate } from '../../src/lib/dates.js';
import { LegacyItem, LegacyLoan, type LegacyStatus } from '../../src/modules/legacy/model.js';
import type { LegacyItemResponse, LegacyLoanResponse } from '../../src/modules/legacy/schemas.js';
import {
  buildApi,
  clientFor,
  enroll,
  newCourse,
  newSubject,
  newUser,
  type Client,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Legado (spec 002): L5, RF-L04, RF-L05 y RF-L06. Centro y personas inventados.
const { app } = buildApi();

interface World {
  daw2: Types.ObjectId;
  ipe: Types.ObjectId;
  donante: Client;
  lector: Client;
  ajeno: Client;
  tutor: Client;
  profe: Client;
}

let w: World;

beforeAll(startTestDb, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  const [donante, lector, ajeno, tutor, profe] = await Promise.all([
    newUser('student', 'Alumna Donante'),
    newUser('student', 'Alumno Lector'),
    newUser('student', 'Alumno de SMR'),
    newUser('teacher', 'Tutora DAW'),
    newUser('teacher', 'Profe'),
  ]);
  const [daw2, smr] = await Promise.all([
    newCourse('2º DAW', { tutorId: tutor._id }),
    newCourse('1º SMR', { cycle: 'SMR', level: 'medio' }),
  ]);
  const ipe = await newSubject('IPE II', [daw2._id], [profe._id]);
  await newSubject('Sistemas Operativos', [smr._id], [profe._id]);
  await Promise.all([
    enroll(donante._id, daw2._id),
    enroll(lector._id, daw2._id),
    enroll(ajeno._id, smr._id),
  ]);
  w = {
    daw2: daw2._id,
    ipe: ipe._id,
    donante: await clientFor(app, donante),
    lector: await clientFor(app, lector),
    ajeno: await clientFor(app, ajeno),
    tutor: await clientFor(app, tutor),
    profe: await clientFor(app, profe),
  };
});

async function proposed(extra: Record<string, unknown> = {}): Promise<string> {
  const res = await w.donante.post('/legacy/items', {
    name: 'Libro de IPE II',
    kind: 'loan',
    condition: 'good',
    subjectId: w.ipe.toString(),
    courseId: w.daw2.toString(),
    noPeopleDeclared: true,
    ...extra,
  });
  expect(res.status).toBe(201);
  return (res.body as LegacyItemResponse).id;
}

async function available(extra: Record<string, unknown> = {}, value?: number): Promise<string> {
  const id = await proposed(extra);
  const res = await w.tutor.post(`/legacy/items/${id}/approve`, {
    location: 'Biblioteca',
    ...(value === undefined ? {} : { estimatedValueCents: value }),
  });
  expect(res.status).toBe(200);
  return id;
}

async function lend(id: string, extra: Record<string, unknown> = {}): Promise<LegacyLoanResponse> {
  const request = await w.lector.post(`/legacy/items/${id}/requests`, { reason: 'Lo necesito' });
  const res = await w.tutor.post(`/legacy/items/${id}/handover`, {
    requestId: (request.body as { id: string }).id,
    ...extra,
  });
  expect(res.status).toBe(201);
  return res.body as LegacyLoanResponse;
}

describe('L5 · aviso en el calendario', () => {
  it('cuenta los objetos disponibles por asignatura del curso', async () => {
    await available();
    await available({ name: 'Otro libro de IPE' });
    await proposed({ name: 'Aún sin aprobar' });
    const res = await w.lector.get(`/legacy/summary?courseId=${w.daw2.toString()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [{ subjectName: 'IPE II', count: 2 }] });
    // Solo quien pertenece al curso.
    expect((await w.ajeno.get(`/legacy/summary?courseId=${w.daw2.toString()}`)).status).toBe(404);
    expect((await w.lector.get('/legacy/summary')).status).toBe(400);
  });
});

describe('RF-L04 · cifras para el centro', () => {
  it('cuenta donaciones, entregas, préstamos y el ahorro estimado', async () => {
    await proposed({ name: 'Pendiente' });
    await lend(await available({}, 2500));
    await lend(await available({ name: 'Cuaderno', kind: 'gift' }, 500));
    await available({ name: 'Sin valor' });
    const res = await w.tutor.get('/legacy/stats');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      donated: 3,
      available: 1,
      pendingApproval: 1,
      handedOver: 2,
      activeLoans: 1,
      overdueLoans: 0,
      savingsCents: 3000,
    });
    expect((await w.lector.get('/legacy/stats')).status).toBe(403);
    expect((await w.profe.get('/legacy/stats')).status).toBe(403);
  });
});

describe('RF-L06 · ranking de promociones', () => {
  it('solo las 3 primeras, sin promociones que no han donado', async () => {
    const donorId = new Types.ObjectId();
    const add = (courseName: string, academicYear: string, status: LegacyStatus, n = 1) =>
      LegacyItem.insertMany(
        Array.from({ length: n }, () => ({
          name: 'Libro',
          kind: 'loan',
          condition: 'good',
          subjectName: 'IPE II',
          subjectKey: 'ipe ii',
          donorId,
          promotion: { courseName, academicYear },
          status,
          noPeopleDeclared: true,
        })),
      );
    await add('2º DAW', '2025-2026', 'available', 3);
    await add('1º SMR', '2026-2027', 'given', 2);
    await add('1º DAW', '2026-2027', 'lent');
    await add('2º SMR', '2026-2027', 'retired');
    await add('2º ASIR', '2026-2027', 'proposed', 5);
    await add('1º ASIR', '2026-2027', 'rejected', 5);

    const res = await w.ajeno.get('/legacy/ranking');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      items: [
        { position: 1, courseName: '2º DAW', academicYear: '2025-2026', donated: 3 },
        { position: 2, courseName: '1º SMR', academicYear: '2026-2027', donated: 2 },
        { position: 3, courseName: '1º DAW', academicYear: '2026-2027', donated: 1 },
      ],
    });
  });

  it('sin donaciones, el ranking está vacío', async () => {
    await proposed();
    expect((await w.lector.get('/legacy/ranking')).body).toEqual({ items: [] });
  });
});

describe('RF-L05 · recordar las devoluciones', () => {
  const today = () => madridDate(new Date());

  it('avisa en los 30 días antes de la devolución o si hay algo vencido', async () => {
    const loan = await lend(await available(), { dueDate: addDays(today(), 60) });
    const remind = async () =>
      ((await w.lector.get('/legacy/me')).body as { remindReturns: boolean }).remindReturns;
    expect(await remind()).toBe(false);
    await LegacyLoan.updateOne({ _id: loan.id }, { $set: { dueDate: addDays(today(), 10) } });
    expect(await remind()).toBe(true);
    await LegacyLoan.updateOne({ _id: loan.id }, { $set: { dueDate: addDays(today(), -1) } });
    expect(await remind()).toBe(true);
    await w.tutor.post(`/legacy/loans/${loan.id}/return`, { condition: 'ok' });
    expect(await remind()).toBe(false);
  });
});
