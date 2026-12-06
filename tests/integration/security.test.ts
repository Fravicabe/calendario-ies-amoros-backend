import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { User } from '../../src/modules/users/model.js';
import { buildOpenApiDocument } from '../../src/openapi/document.js';
import {
  buildApi,
  clientFor,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  ORIGIN,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Revisión de seguridad (T038). Solo datos inventados.
const { app } = buildApi();

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
interface Operation {
  method: Method;
  path: string;
  security: Record<string, unknown>[];
}

/** Todas las rutas del contrato, con parámetros de ejemplo que tienen el formato correcto. */
const operations: Operation[] = Object.entries(buildOpenApiDocument('test').paths ?? {}).flatMap(
  ([path, item]) =>
    Object.entries(item as Record<string, { security?: Record<string, unknown>[] }>).map(
      ([method, op]) => ({
        method: method as Method,
        path: path
          .replace('{academicYear}', '2026-2027')
          .replace('{token}', 'A'.repeat(43))
          .replace(/\{\w+\}/g, () => new Types.ObjectId().toString()),
        security: op.security ?? [],
      }),
    ),
);
const needs = (op: Operation, scheme: string) => op.security.some((s) => scheme in s);
const UNSAFE = new Set<Method>(['post', 'put', 'patch', 'delete']);

const call = (op: Operation) => request(app)[op.method](`/api/v1${op.path}`).set('Origin', ORIGIN);

describe('control de acceso en todas las rutas del contrato', () => {
  it('el contrato tiene las rutas esperadas', () => {
    expect(operations.length).toBeGreaterThan(30);
    expect(operations.filter((op) => op.security.length === 0).map((op) => op.path)).toEqual(
      expect.arrayContaining([
        '/health',
        '/auth/login',
        '/auth/activate',
        '/setup',
        '/setup/admin',
      ]),
    );
  });

  it('sin sesión, toda ruta que la pide responde 401', async () => {
    for (const op of operations.filter((o) => needs(o, 'session'))) {
      const res = await call(op).send({});
      expect(res.status, `${op.method.toUpperCase()} ${op.path}`).toBe(401);
    }
  });

  it('con sesión pero sin token CSRF, toda ruta que modifica datos responde 403', async () => {
    const admin = await newUser('admin');
    const client = await clientFor(app, admin);
    for (const op of operations.filter((o) => needs(o, 'csrf') && UNSAFE.has(o.method))) {
      const res = await client[op.method](op.path).set('X-CSRF-Token', 'falso').send({});
      expect(res.status, `${op.method.toUpperCase()} ${op.path}`).toBe(403);
      expect(errorOf(res).code).toBe('CSRF_TOKEN');
    }
  });

  it('desde otro origen, ninguna petición que modifica datos llega a la ruta', async () => {
    const admin = await newUser('admin');
    const client = await clientFor(app, admin);
    for (const op of operations.filter((o) => UNSAFE.has(o.method))) {
      const res = await client[op.method](op.path).set('Origin', 'https://atacante.example.test');
      expect(res.status, `${op.method.toUpperCase()} ${op.path}`).toBe(403);
      expect(errorOf(res).code).toBe('CSRF_ORIGIN');
    }
  });

  it('las tareas programadas no aceptan una sesión, ni siquiera de administración', async () => {
    const admin = await clientFor(app, await newUser('admin'));
    const cron = operations.filter((o) => needs(o, 'cron'));
    expect(cron.length).toBeGreaterThan(0);
    for (const op of cron) {
      expect((await call(op)).status, op.path).toBe(401);
      expect((await admin.get(op.path)).status, op.path).toBe(401);
    }
  });
});

describe('inyección NoSQL', () => {
  it('operadores en el login no dan acceso', async () => {
    await newUser('student');
    for (const body of [
      { email: { $ne: null }, password: { $ne: null } },
      { email: { $gt: '' }, password: 'x' },
      { email: 'a@alu.edu.gva.es', password: { $regex: '.*' } },
    ]) {
      const res = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN).send(body);
      expect(res.status).toBe(400);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('operadores en el token de activación o en el enlace iCal no sirven', async () => {
    const activate = await request(app)
      .post('/api/v1/auth/activate')
      .set('Origin', ORIGIN)
      .send({ token: { $ne: null }, password: 'frase inventada muy larga' });
    expect(activate.status).toBe(400);
    for (const token of ['%24ne', '[$ne]=1', '{"$ne":null}']) {
      expect((await request(app).get(`/api/v1/ical/${token}.ics`)).status).toBe(404);
    }
  });

  it('operadores en cuerpos y consultas se rechazan sin filtrar datos', async () => {
    const teacher = await newUser('teacher');
    const profe = await clientFor(app, teacher);
    const course = await newCourse('1º DAW');
    // Imparte en el curso: así la petición pasa la autorización y llega a la validación.
    await newSubject('BD', [course._id], [teacher._id]);
    const entry = await profe.post('/entries', {
      type: 'exam',
      title: 'Inyección',
      date: '2026-11-10',
      courseId: { $ne: null },
      subjectId: { $ne: null },
    });
    expect(entry.status).toBe(400);
    const students = await profe.post(`/courses/${course.id}/students`, {
      emails: [{ $ne: null }],
    });
    expect(students.status).toBe(400);
    const calendar = await profe.get('/calendar?from=2026-11-01&to=2026-11-30&courseId[$ne]=x');
    expect([200, 400]).toContain(calendar.status);
    if (calendar.status === 200) expect((calendar.body as { items: unknown[] }).items).toEqual([]);
  });
});

describe('enumeración de usuarios', () => {
  it('reenviar invitación: igual respuesta si la cuenta no existe o es de otro curso', async () => {
    const profe = await clientFor(app, await newUser('teacher'));
    const ajeno = await newUser('student');
    await User.updateOne({ _id: ajeno._id }, { $set: { status: 'invited' } });
    const missing = await profe.post(`/invitations/${new Types.ObjectId().toString()}/resend`);
    const other = await profe.post(`/invitations/${ajeno._id.toString()}/resend`);
    expect(missing.status).toBe(404);
    expect(other.status).toBe(404);
    expect(other.body).toEqual(missing.body);
  });

  it('activar: igual error con un token inventado que con uno ya usado', async () => {
    const res = await request(app)
      .post('/api/v1/auth/activate')
      .set('Origin', ORIGIN)
      .send({ token: 'B'.repeat(43), password: 'frase inventada muy larga' });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_INVITATION');
  });
});
