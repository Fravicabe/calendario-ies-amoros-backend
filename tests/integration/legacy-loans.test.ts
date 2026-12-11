import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LegacyLoan } from '../../src/modules/legacy/model.js';
import type {
  LegacyItemResponse,
  LegacyLoanResponse,
  LegacyRequestResponse,
} from '../../src/modules/legacy/schemas.js';
import { Settings } from '../../src/modules/settings/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  YEAR,
  type Client,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Legado (spec 002), escenarios L3 y L4 y RF-L03. Centro y personas inventados.
const { app } = buildApi();

interface World {
  daw2: Types.ObjectId;
  ipe: Types.ObjectId;
  donante: Client;
  lector: Client;
  lectora: Client;
  lectorId: Types.ObjectId;
  lectoraId: Types.ObjectId;
  profe: Client;
  tutor: Client;
}

let w: World;

beforeAll(startTestDb, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  const [donante, lector, lectora, profe, tutor] = await Promise.all([
    newUser('student', 'Alumna Donante'),
    newUser('student', 'Alumno Lector'),
    newUser('student', 'Alumna Lectora'),
    newUser('teacher', 'Profe'),
    newUser('teacher', 'Tutora DAW'),
  ]);
  const daw2 = await newCourse('2º DAW', { tutorId: tutor._id });
  const ipe = await newSubject('IPE II', [daw2._id], [profe._id]);
  await Promise.all([donante, lector, lectora].map((s) => enroll(s._id, daw2._id)));
  w = {
    daw2: daw2._id,
    ipe: ipe._id,
    donante: await clientFor(app, donante),
    lector: await clientFor(app, lector),
    lectora: await clientFor(app, lectora),
    lectorId: lector._id,
    lectoraId: lectora._id,
    profe: await clientFor(app, profe),
    tutor: await clientFor(app, tutor),
  };
});

/** Un objeto propuesto por la donante y aprobado por la tutora. */
async function available(extra: Record<string, unknown> = {}): Promise<string> {
  const proposed = await w.donante.post('/legacy/items', {
    name: 'Libro de IPE II',
    kind: 'loan',
    condition: 'good',
    subjectId: w.ipe.toString(),
    courseId: w.daw2.toString(),
    noPeopleDeclared: true,
    ...extra,
  });
  expect(proposed.status).toBe(201);
  const id = (proposed.body as LegacyItemResponse).id;
  expect(
    (await w.tutor.post(`/legacy/items/${id}/approve`, { location: 'Biblioteca' })).status,
  ).toBe(200);
  return id;
}

async function ask(client: Client, itemId: string): Promise<LegacyRequestResponse> {
  const res = await client.post(`/legacy/items/${itemId}/requests`, { reason: 'Lo necesito' });
  expect(res.status).toBe(201);
  return res.body as LegacyRequestResponse;
}

async function handOver(itemId: string, requestId: string, extra: Record<string, unknown> = {}) {
  return w.tutor.post(`/legacy/items/${itemId}/handover`, { requestId, ...extra });
}

const lastYear = Number(YEAR.slice(5));

describe('L3 · pedir un objeto', () => {
  it('pide un objeto disponible y queda el primero de la cola', async () => {
    const id = await available();
    const request = await ask(w.lector, id);
    expect(request).toMatchObject({ status: 'pending', position: 1, item: { id } });
    expect(request).not.toHaveProperty('student');
    const again = await w.lector.post(`/legacy/items/${id}/requests`, { reason: 'Otra vez' });
    expect([again.status, errorOf(again).code]).toEqual([409, 'ALREADY_REQUESTED']);
  });

  it('no se piden objetos propios, pendientes, ni siendo profesorado', async () => {
    const id = await available();
    const own = await w.donante.post(`/legacy/items/${id}/requests`, { reason: 'Mío' });
    expect(errorOf(own).code).toBe('OWN_ITEM');
    expect((await w.profe.post(`/legacy/items/${id}/requests`, { reason: 'x' })).status).toBe(403);
    expect((await w.lector.post(`/legacy/items/${id}/requests`, {})).status).toBe(400);
    const proposed = await w.donante.post('/legacy/items', {
      name: 'Calculadora',
      kind: 'loan',
      condition: 'good',
      subjectId: w.ipe.toString(),
      courseId: w.daw2.toString(),
      noPeopleDeclared: true,
    });
    const pendingId = (proposed.body as LegacyItemResponse).id;
    expect(
      (await w.lector.post(`/legacy/items/${pendingId}/requests`, { reason: 'x' })).status,
    ).toBe(404);
  });

  it('pedir y cancelar sin fin no vale: como mucho 15 peticiones en 24 horas', async () => {
    const id = await available();
    for (let i = 0; i < 15; i += 1) {
      const request = await ask(w.lector, id);
      expect((await w.lector.delete(`/legacy/requests/${request.id}`)).status).toBe(204);
    }
    const res = await w.lector.post(`/legacy/items/${id}/requests`, { reason: 'x' });
    expect([res.status, errorOf(res).code]).toEqual([429, 'DAILY_REQUEST_LIMIT']);
  });

  it('como mucho 3 peticiones pendientes; cancelar libera una', async () => {
    const ids = [];
    for (let i = 0; i < 4; i += 1) ids.push(await available({ name: `Libro ${String(i)}` }));
    const first = await ask(w.lector, ids[0] ?? '');
    await ask(w.lector, ids[1] ?? '');
    await ask(w.lector, ids[2] ?? '');
    const fourth = await w.lector.post(`/legacy/items/${ids[3] ?? ''}/requests`, { reason: 'x' });
    expect([fourth.status, errorOf(fourth).code]).toEqual([409, 'REQUEST_LIMIT']);
    expect((await w.lectora.delete(`/legacy/requests/${first.id}`)).status).toBe(404);
    expect((await w.lector.delete(`/legacy/requests/${first.id}`)).status).toBe(204);
    expect((await w.lector.delete(`/legacy/requests/${first.id}`)).status).toBe(404);
    await ask(w.lector, ids[3] ?? '');
  });

  it('la cola da prioridad a quien no tiene préstamos activos', async () => {
    const lent = await available({ name: 'Diccionario' });
    const firstLoan = await ask(w.lector, lent);
    expect((await handOver(lent, firstLoan.id)).status).toBe(201);

    const id = await available();
    await ask(w.lector, id); // pide primero, pero ya tiene un préstamo
    await ask(w.lectora, id);
    const queue = await w.tutor.get(`/legacy/items/${id}/requests`);
    const items = (queue.body as { items: LegacyRequestResponse[] }).items;
    expect(items.map((r) => [r.student?.name, r.position, r.activeLoans])).toEqual([
      ['Alumna Lectora', 1, 0],
      ['Alumno Lector', 2, 1],
    ]);
    // Su propia vista lo refleja, sin nombres.
    const me = await w.lector.get('/legacy/me');
    const mine = (me.body as { requests: LegacyRequestResponse[] }).requests;
    expect(mine.map((r) => [r.item.id, r.position])).toEqual([[id, 2]]);
    // La cola es solo para quien gestiona.
    expect((await w.lector.get(`/legacy/items/${id}/requests`)).status).toBe(403);
    expect((await w.profe.get(`/legacy/items/${id}/requests`)).status).toBe(403);
  });
});

describe('L4 · entregar y recoger', () => {
  it('entrega un préstamo hasta el 30 de junio y lo recoge en buen estado', async () => {
    const id = await available();
    const request = await ask(w.lector, id);
    const res = await handOver(id, request.id);
    expect(res.status).toBe(201);
    const loan = res.body as LegacyLoanResponse;
    expect(loan).toMatchObject({
      kind: 'loan',
      dueDate: `${String(lastYear)}-06-30`,
      overdue: false,
      returnedAt: null,
      student: { name: 'Alumno Lector' },
      handedBy: { name: 'Tutora DAW' },
    });
    expect(((await w.tutor.get(`/legacy/items/${id}`)).body as LegacyItemResponse).status).toBe(
      'lent',
    );
    // Ya no está en el catálogo ni se puede entregar otra vez.
    expect(((await w.lectora.get('/legacy/items')).body as { items: unknown[] }).items).toEqual([]);
    expect(errorOf(await handOver(id, request.id)).code).toBe('INVALID_STATUS');

    const back = await w.tutor.post(`/legacy/loans/${loan.id}/return`, { condition: 'ok' });
    expect(back.status).toBe(200);
    expect((back.body as LegacyLoanResponse).returnCondition).toBe('ok');
    const item = (await w.tutor.get(`/legacy/items/${id}`)).body as LegacyItemResponse;
    expect(item.status).toBe('available');
    expect(item.history?.map((h) => h.action)).toEqual([
      'proposed',
      'approved',
      'lent',
      'returned',
    ]);
    const again = await w.tutor.post(`/legacy/loans/${loan.id}/return`, { condition: 'ok' });
    expect(errorOf(again).code).toBe('INVALID_STATUS');
  });

  it('saltarse la cola exige un motivo, que queda en el historial', async () => {
    const id = await available();
    await ask(w.lector, id);
    const second = await ask(w.lectora, id);
    const noReason = await handOver(id, second.id);
    expect([noReason.status, errorOf(noReason).code]).toEqual([400, 'SKIP_REASON_REQUIRED']);
    const res = await handOver(id, second.id, { skipReason: 'Repite curso y lo necesita ya' });
    expect(res.status).toBe(201);
    const item = (await w.tutor.get(`/legacy/items/${id}`)).body as LegacyItemResponse;
    expect(item.history?.at(-1)).toMatchObject({
      action: 'lent',
      note: 'Repite curso y lo necesita ya',
    });
    // El otro sigue esperando a que lo devuelvan.
    const me = (await w.lector.get('/legacy/me')).body as { requests: LegacyRequestResponse[] };
    expect(me.requests.map((r) => r.position)).toEqual([1]);
  });

  it('una donación definitiva no vuelve y cierra las demás peticiones', async () => {
    const id = await available({ name: 'Cuaderno', kind: 'gift' });
    const first = await ask(w.lector, id);
    await ask(w.lectora, id);
    const res = await handOver(id, first.id, { dueDate: '2099-01-01' });
    expect(res.body).toMatchObject({ kind: 'gift', dueDate: null });
    expect(((await w.tutor.get(`/legacy/items/${id}`)).body as LegacyItemResponse).status).toBe(
      'given',
    );
    const me = (await w.lectora.get('/legacy/me')).body as { requests: unknown[] };
    expect(me.requests).toEqual([]);
    const loan = res.body as LegacyLoanResponse;
    expect(
      (await w.tutor.post(`/legacy/loans/${loan.id}/return`, { condition: 'ok' })).status,
    ).toBe(404);
  });

  it('devuelto deteriorado se retira y cierra la cola', async () => {
    const id = await available();
    const first = await ask(w.lector, id);
    await ask(w.lectora, id);
    const loan = (await handOver(id, first.id)).body as LegacyLoanResponse;
    const res = await w.tutor.post(`/legacy/loans/${loan.id}/return`, {
      condition: 'damaged',
      note: 'Le faltan páginas',
    });
    expect(res.status).toBe(200);
    expect(((await w.tutor.get(`/legacy/items/${id}`)).body as LegacyItemResponse).status).toBe(
      'retired',
    );
    const me = (await w.lectora.get('/legacy/me')).body as { requests: unknown[] };
    expect(me.requests).toEqual([]);
  });

  it('solo quien gestiona entrega y recoge; la petición debe ser de ese objeto', async () => {
    const id = await available();
    const other = await available({ name: 'Otro' });
    const request = await ask(w.lector, id);
    expect(
      (await w.profe.post(`/legacy/items/${id}/handover`, { requestId: request.id })).status,
    ).toBe(403);
    const wrong = await handOver(other, request.id);
    expect([wrong.status, errorOf(wrong).code]).toEqual([404, 'REQUEST_NOT_FOUND']);
    const past = await handOver(id, request.id, { dueDate: '2000-01-01' });
    expect(errorOf(past).code).toBe('INVALID_DUE_DATE');
    const far = await handOver(id, request.id, { dueDate: '4026-06-30' });
    expect([far.status, errorOf(far).code]).toEqual([400, 'INVALID_DUE_DATE']);
    const impossible = await handOver(id, request.id, { dueDate: '2026-13-45' });
    expect(impossible.status).toBe(400);
    const loan = (await handOver(id, request.id)).body as LegacyLoanResponse;
    expect(
      (await w.profe.post(`/legacy/loans/${loan.id}/return`, { condition: 'ok' })).status,
    ).toBe(403);
    expect(
      (await w.tutor.post('/legacy/loans/665f0000000000000000ffff/return', { condition: 'ok' }))
        .status,
    ).toBe(404);
  });
});

describe('límites y retrasos', () => {
  it('con el máximo de préstamos no pide más préstamos, pero sí donaciones definitivas', async () => {
    await Settings.updateOne({ key: 'global' }, { $set: { maxActiveLoans: 1 } }, { upsert: true });
    const first = await available({ name: 'Libro 1' });
    await handOver(first, (await ask(w.lector, first)).id);
    const second = await available({ name: 'Libro 2' });
    const res = await w.lector.post(`/legacy/items/${second}/requests`, { reason: 'x' });
    expect([res.status, errorOf(res).code]).toEqual([409, 'LOAN_LIMIT']);
    const gift = await available({ name: 'Bolígrafos', kind: 'gift' });
    await ask(w.lector, gift);

    // También se comprueba al entregar: pidió antes de llegar al límite.
    const third = await available({ name: 'Libro 3' });
    const early = await ask(w.lectora, third);
    const other = await available({ name: 'Libro 4' });
    await handOver(other, (await ask(w.lectora, other)).id);
    const late = await handOver(third, early.id);
    expect(errorOf(late).code).toBe('LOAN_LIMIT');

    const me = (await w.lector.get('/legacy/me')).body as Record<string, unknown>;
    expect(me).toMatchObject({ activeLoans: 1, maxActiveLoans: 1, overdue: false });
  });

  it('con un préstamo vencido no puede pedir nada (L4)', async () => {
    const id = await available();
    const loan = (await handOver(id, (await ask(w.lector, id)).id)).body as LegacyLoanResponse;
    await LegacyLoan.updateOne({ _id: loan.id }, { $set: { dueDate: '2001-06-30' } });
    const gift = await available({ name: 'Bolígrafos', kind: 'gift' });
    const res = await w.lector.post(`/legacy/items/${gift}/requests`, { reason: 'x' });
    expect([res.status, errorOf(res).code]).toEqual([409, 'OVERDUE_LOAN']);
    expect(((await w.lector.get('/legacy/me')).body as { overdue: boolean }).overdue).toBe(true);

    const overdue = await w.tutor.get('/legacy/loans?status=overdue');
    const items = (overdue.body as { items: LegacyLoanResponse[] }).items;
    expect(items.map((l) => [l.student?.name, l.overdue])).toEqual([['Alumno Lector', true]]);
    const active = await w.tutor.get('/legacy/loans');
    expect((active.body as { items: unknown[] }).items).toHaveLength(1);
    expect((await w.lector.get('/legacy/loans')).status).toBe(403);
    expect((await w.profe.get('/legacy/loans')).status).toBe(403);
  });
});

describe('RF-L03 · historial de un alumno', () => {
  it('el profesorado ve lo donado, lo pedido y lo prestado', async () => {
    const id = await available();
    const other = await available({ name: 'Calculadora' });
    await handOver(id, (await ask(w.lector, id)).id);
    await ask(w.lector, other);
    const res = await w.profe.get(`/legacy/students/${w.lectorId.toString()}/history`);
    expect(res.status).toBe(200);
    const body = res.body as {
      student: { name: string };
      requests: LegacyRequestResponse[];
      loans: LegacyLoanResponse[];
    };
    expect(body.student.name).toBe('Alumno Lector');
    expect(body.requests.map((r) => [r.item.name, r.status, r.position])).toEqual([
      ['Calculadora', 'pending', 1],
      ['Libro de IPE II', 'fulfilled', null],
    ]);
    expect(body.loans.map((l) => [l.item.name, l.handedBy?.name])).toEqual([
      ['Libro de IPE II', 'Tutora DAW'],
    ]);
    expect((await w.lectora.get(`/legacy/students/${w.lectorId.toString()}/history`)).status).toBe(
      403,
    );
    const teacherId = '665f0000000000000000ffff';
    expect((await w.profe.get(`/legacy/students/${teacherId}/history`)).status).toBe(404);
  });
});
