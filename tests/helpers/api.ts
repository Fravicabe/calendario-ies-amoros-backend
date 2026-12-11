import type { Types } from 'mongoose';
import request from 'supertest';
import { vi } from 'vitest';
import { createApp } from '../../src/create-app.js';
import type { ErrorBody } from '../../src/lib/errors.js';
import { createLogger } from '../../src/lib/logger.js';
import { MemoryMailer } from '../../src/lib/mailer.js';
import { createSession } from '../../src/modules/auth/session.service.js';
import { Course } from '../../src/modules/courses/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Subject } from '../../src/modules/subjects/model.js';
import { User, type Role } from '../../src/modules/users/model.js';
import { createApiRouter, type ApiDeps } from '../../src/routes.js';
import { MemoryBackupStore } from './backup-store.js';

// Solo datos inventados.
export const ORIGIN = 'https://calendario.example.test';
export const PEPPER = 'p'.repeat(32);
export const CRON_SECRET = 'c'.repeat(32);
export const YEAR = '2026-2027';
/** «Hoy» para las fechas permitidas en notas personales: los tests no caducan. */
export const TODAY = new Date('2026-11-16T09:00:00Z');

/** App completa con correo en memoria y sin llamadas a HIBP. */
export function buildApi(overrides: Partial<ApiDeps> = {}) {
  const mailer = new MemoryMailer();
  const deps: ApiDeps = {
    pepper: PEPPER,
    appOrigin: ORIGIN,
    cronSecret: CRON_SECRET,
    backupStore: new MemoryBackupStore(),
    fetch: vi.fn<typeof fetch>(() => Promise.resolve(new Response(''))),
    logger: { warn: vi.fn() },
    mailer,
    connect: () => Promise.resolve(),
    clock: () => TODAY,
    ...overrides,
  };
  const app = createApp({
    logger: createLogger({ level: 'silent' }),
    extraRoutes: createApiRouter(deps),
  });
  return { app, mailer, deps };
}

export const errorOf = (res: request.Response) => (res.body as ErrorBody).error;

let counter = 0;

/** Usuario activo con un correo único del dominio que corresponde a su rol. */
export async function newUser(role: Role, name = `Persona ${role}`) {
  counter += 1;
  const domain = role === 'student' ? 'alu.edu.gva.es' : 'edu.gva.es';
  return User.create({
    name,
    email: `${role}.${String(counter)}@${domain}`,
    role,
    status: 'active',
    // No se usa para entrar: las sesiones se crean directamente.
    passwordHash: '$argon2id$inventado',
  });
}

export function newCourse(name: string, extra: Record<string, unknown> = {}) {
  return Course.create({ name, cycle: 'DAW', level: 'superior', academicYear: YEAR, ...extra });
}

export function newSubject(
  name: string,
  courseIds: Types.ObjectId[],
  teacherIds: Types.ObjectId[],
  academicYear = YEAR,
) {
  return Subject.create({ name, courseIds, teacherIds, academicYear });
}

export function enroll(studentId: Types.ObjectId, courseId: Types.ObjectId) {
  return Enrollment.create({ studentId, courseId });
}

export interface Client {
  get(path: string): request.Test;
  post(path: string, body?: object): request.Test;
  put(path: string, body?: object): request.Test;
  patch(path: string, body?: object): request.Test;
  delete(path: string): request.Test;
  /** PUT con un cuerpo binario, como la subida de fotos. */
  upload(path: string, data: Buffer, type: string): request.Test;
}

/** Cliente con sesión (cookie + CSRF) del usuario indicado. Sin usuario: sin sesión. */
export async function clientFor(
  app: Parameters<typeof request>[0],
  user?: { _id: Types.ObjectId; role: Role },
): Promise<Client> {
  const session = user ? await createSession(user, { pepper: PEPPER }) : undefined;
  const withAuth = (test: request.Test) => {
    test.set('Origin', ORIGIN);
    if (session)
      test.set('Cookie', `__Host-sid=${session.token}`).set('X-CSRF-Token', session.csrfToken);
    return test;
  };
  const agent = request(app);
  return {
    get: (path) => withAuth(agent.get(`/api/v1${path}`)),
    post: (path, body = {}) => withAuth(agent.post(`/api/v1${path}`)).send(body),
    put: (path, body = {}) => withAuth(agent.put(`/api/v1${path}`)).send(body),
    patch: (path, body = {}) => withAuth(agent.patch(`/api/v1${path}`)).send(body),
    delete: (path) => withAuth(agent.delete(`/api/v1${path}`)),
    upload: (path, data, type) =>
      withAuth(agent.put(`/api/v1${path}`))
        .set('Content-Type', type)
        .send(data),
  };
}
