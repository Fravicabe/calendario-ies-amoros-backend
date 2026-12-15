import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/create-app.js';
import type { ErrorBody } from '../../src/lib/errors.js';
import { createLogger } from '../../src/lib/logger.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { MemoryMailer } from '../../src/lib/mailer.js';
import { createInvitation } from '../../src/modules/auth/invitation.service.js';
import { Course } from '../../src/modules/courses/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Subject } from '../../src/modules/subjects/model.js';
import { User, type Role } from '../../src/modules/users/model.js';
import { createApiRouter } from '../../src/routes.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';
import { MemoryBackupStore } from '../helpers/backup-store.js';

// Solo datos inventados.
const ORIGIN = 'https://calendario.example.test';
const PASSWORD = 'frase inventada para pruebas';
const NEW_PASSWORD = 'otra frase inventada distinta';
// Contraseña que el HIBP simulado da por filtrada (vector SHA-1 precalculado).
const PWNED = 'contraseña filtrada inventada';
const PWNED_SUFFIX = '7007634673A1EFA39E912C8BAE68B7D1B37';
const YEAR = '2026-2027';

const hibp = vi.fn<typeof fetch>(() =>
  Promise.resolve(new Response(`${PWNED_SUFFIX}:5\r\nAAAAA:0\r\n`)),
);
const connect = vi.fn(() => Promise.resolve());

const app = createApp({
  logger: createLogger({ level: 'silent' }),
  extraRoutes: createApiRouter({
    pepper: 'p'.repeat(32),
    appOrigin: ORIGIN,
    cronSecret: 'c'.repeat(32),
    backupStore: new MemoryBackupStore(),
    fetch: hibp,
    logger: { warn: vi.fn() },
    mailer: new MemoryMailer(),
    connect,
  }),
});

let passwordHash: string;
const errorOf = (res: request.Response) => (res.body as ErrorBody).error;

async function newUser(role: Role, email: string) {
  return User.create({ name: `Persona ${role}`, email, role, status: 'active', passwordHash });
}

function newCourse(name: string, extra: Record<string, unknown> = {}) {
  return Course.create({ name, cycle: 'DAW', level: 'superior', academicYear: YEAR, ...extra });
}

const STUDENT = 'alumna.inventada@alu.edu.gva.es';
const TEACHER = 'profe.inventado@edu.gva.es';

/** Inicia sesión y devuelve la cookie y el token CSRF. */
async function signIn(email: string, password = PASSWORD) {
  const res = await request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password });
  expect(res.status).toBe(200);
  const cookie = sessionCookie(res);
  return { cookie, csrf: (res.body as { csrfToken: string }).csrfToken, res };
}

function sessionCookie(res: request.Response): string {
  const header = res.headers['set-cookie'] as unknown as string[];
  const raw = header.find((c) => c.startsWith('__Host-sid='));
  expect(raw).toBeDefined();
  return String(raw).split(';')[0] ?? '';
}

const me = (cookie: string) => request(app).get('/api/v1/auth/me').set('Cookie', cookie);

const changePassword = (session: { cookie: string; csrf: string }, body: Record<string, unknown>) =>
  request(app)
    .post('/api/v1/auth/password')
    .set('Origin', ORIGIN)
    .set('Cookie', session.cookie)
    .set('X-CSRF-Token', session.csrf)
    .send(body);

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
  passwordHash = await hashPassword(PASSWORD);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('POST /auth/login', () => {
  it('abre sesión con una cookie segura y no devuelve datos sensibles', async () => {
    await newUser('student', STUDENT);
    const { res } = await signIn(STUDENT);
    const cookie = (res.headers['set-cookie'] as unknown as string[]).join(';');
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/Secure/);
    expect(cookie).toMatch(/SameSite=Lax/);
    expect(cookie).toMatch(/Path=\//);
    expect(res.body).toEqual({
      user: {
        id: expect.any(String) as string,
        role: 'student',
        name: 'Persona student',
        email: STUDENT,
        locale: 'es',
        headOfStudies: false,
        legacyManager: false,
      },
      csrfToken: expect.any(String) as string,
    });
    expect(JSON.stringify(res.body)).not.toContain('argon2');
    expect(connect).toHaveBeenCalled();
  });

  it('credenciales incorrectas → 401 INVALID_CREDENTIALS sin cookie', async () => {
    await newUser('student', STUDENT);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: STUDENT, password: 'no es la buena' });
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('INVALID_CREDENTIALS');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it.each([
    [{ email: STUDENT }],
    [{ email: STUDENT, password: '' }],
    [{ email: STUDENT, password: 'x'.repeat(129) }],
    [{ email: { $ne: null }, password: PASSWORD }],
    [{ email: STUDENT, password: PASSWORD, role: 'admin' }],
  ])('cuerpo no válido → 400 VALIDATION_ERROR (%j)', async (body) => {
    const res = await request(app).post('/api/v1/auth/login').set('Origin', ORIGIN).send(body);
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_ERROR');
  });

  it('desde otro origen → 403 CSRF_ORIGIN', async () => {
    await newUser('student', STUDENT);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', 'https://atacante.example.test')
      .send({ email: STUDENT, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(errorOf(res).code).toBe('CSRF_ORIGIN');
  });

  it('volver a entrar cierra la sesión anterior del mismo navegador', async () => {
    await newUser('student', STUDENT);
    const first = await signIn(STUDENT);
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .set('Cookie', first.cookie)
      .set('X-CSRF-Token', first.csrf)
      .send({ email: STUDENT, password: PASSWORD });
    expect(res.status).toBe(200);
    expect((await me(first.cookie)).status).toBe(401);
    expect((await me(sessionCookie(res))).status).toBe(200);
  });
});

describe('POST /auth/activate', () => {
  async function invitationToken() {
    const user = await User.create({
      name: 'Alumna Invitada',
      email: 'invitada.inventada@alu.edu.gva.es',
      role: 'student',
    });
    const { link } = await createInvitation(user, user._id, {
      pepper: 'p'.repeat(32),
      appOrigin: ORIGIN,
      mailer: new MemoryMailer(),
      logger: { warn: vi.fn() },
    });
    return link.split('#')[1] ?? '';
  }

  const activate = (body: Record<string, unknown>) =>
    request(app).post('/api/v1/auth/activate').set('Origin', ORIGIN).send(body);

  it('activa la cuenta y abre sesión con cookie', async () => {
    const token = await invitationToken();
    const res = await activate({ token, password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      user: { email: 'invitada.inventada@alu.edu.gva.es', role: 'student' },
    });
    expect((await me(sessionCookie(res))).status).toBe(200);
  });

  it('guarda el nombre real que escribe al activar; sin nombre, se queda el provisional', async () => {
    const token = await invitationToken();
    const res = await activate({ token, password: NEW_PASSWORD, name: '  Ana García López ' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { name: 'Ana García López' } });
    expect((await User.findOne({ email: 'invitada.inventada@alu.edu.gva.es' }).lean())?.name).toBe(
      'Ana García López',
    );
  });

  it('nombre en blanco → 400 VALIDATION_ERROR sin gastar el enlace', async () => {
    const token = await invitationToken();
    expect(errorOf(await activate({ token, password: NEW_PASSWORD, name: '   ' })).code).toBe(
      'VALIDATION_ERROR',
    );
    const res = await activate({ token, password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { name: 'Alumna Invitada' } });
  });

  it('si había otra sesión en el navegador, la cierra', async () => {
    await newUser('student', STUDENT);
    const previous = await signIn(STUDENT);
    const token = await invitationToken();
    const res = await request(app)
      .post('/api/v1/auth/activate')
      .set('Origin', ORIGIN)
      .set('Cookie', previous.cookie)
      .set('X-CSRF-Token', previous.csrf)
      .send({ token, password: NEW_PASSWORD });
    expect(res.status).toBe(200);
    expect((await me(previous.cookie)).status).toBe(401);
  });

  it('token con formato no válido → 400 VALIDATION_ERROR; token desconocido → INVALID_INVITATION', async () => {
    expect(errorOf(await activate({ token: 'corto', password: NEW_PASSWORD })).code).toBe(
      'VALIDATION_ERROR',
    );
    const res = await activate({ token: 'A'.repeat(43), password: NEW_PASSWORD });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_INVITATION');
  });
});

describe('GET /auth/me', () => {
  it('sin sesión → 401 UNAUTHENTICATED', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('UNAUTHENTICATED');
  });

  it('alumnado: sus cursos no archivados y si es delegado o subdelegado', async () => {
    const student = await newUser('student', STUDENT);
    const a = await newCourse('1º DAW', { delegateId: student._id });
    const b = await newCourse('2º SMR', { subdelegateId: student._id });
    const archived = await newCourse('1º ASIR', { archived: true });
    await newCourse('Ajeno');
    for (const c of [a, b, archived]) {
      await Enrollment.create({ studentId: student._id, courseId: c._id });
    }

    const { cookie, csrf } = await signIn(STUDENT);
    const res = await me(cookie);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ user: { email: STUDENT, role: 'student' }, csrfToken: csrf });
    expect((res.body as { courses: unknown }).courses).toEqual([
      {
        id: String(a._id),
        name: '1º DAW',
        academicYear: YEAR,
        roles: ['student', 'delegate'],
        delegatesCanPublish: false,
        delegateSubjects: [],
      },
      {
        id: String(b._id),
        name: '2º SMR',
        academicYear: YEAR,
        roles: ['student', 'subdelegate'],
        delegatesCanPublish: false,
        delegateSubjects: [],
      },
    ]);
  });

  it('profesorado: cursos donde imparte y de los que es tutor', async () => {
    const teacher = await newUser('teacher', TEACHER);
    const daw = await newCourse('1º DAW');
    const smr = await newCourse('2º SMR', { tutorId: teacher._id });
    const asir = await newCourse('1º ASIR', { tutorId: teacher._id });
    await Subject.create({
      name: 'IPE',
      academicYear: YEAR,
      courseIds: [daw._id, asir._id],
      teacherIds: [teacher._id],
    });

    const { cookie } = await signIn(TEACHER);
    const res = await me(cookie);
    expect((res.body as { courses: unknown }).courses).toEqual([
      {
        id: String(asir._id),
        name: '1º ASIR',
        academicYear: YEAR,
        roles: ['teacher', 'tutor'],
        delegatesCanPublish: false,
        delegateSubjects: [],
      },
      {
        id: String(daw._id),
        name: '1º DAW',
        academicYear: YEAR,
        roles: ['teacher'],
        delegatesCanPublish: false,
        delegateSubjects: [],
      },
      {
        id: String(smr._id),
        name: '2º SMR',
        academicYear: YEAR,
        roles: ['tutor'],
        delegatesCanPublish: false,
        delegateSubjects: [],
      },
    ]);
  });

  it('administración: sin cursos', async () => {
    await newUser('admin', 'jefatura.inventada@edu.gva.es');
    const { cookie } = await signIn('jefatura.inventada@edu.gva.es');
    const res = await me(cookie);
    expect(res.body).toMatchObject({ user: { role: 'admin' }, courses: [] });
  });
});

describe('POST /auth/logout', () => {
  it('sin token CSRF → 403; con él cierra la sesión y borra la cookie', async () => {
    await newUser('student', STUDENT);
    const { cookie, csrf } = await signIn(STUDENT);
    const logout = () =>
      request(app).post('/api/v1/auth/logout').set('Origin', ORIGIN).set('Cookie', cookie);

    const forged = await logout();
    expect(forged.status).toBe(403);
    expect(errorOf(forged).code).toBe('CSRF_TOKEN');

    const res = await logout().set('X-CSRF-Token', csrf);
    expect(res.status).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/__Host-sid=;.*Expires=Thu, 01 Jan 1970/);
    expect((await me(cookie)).status).toBe(401);
    expect(await Session.countDocuments()).toBe(0);
  });

  it('sin sesión → 401', async () => {
    const res = await request(app).post('/api/v1/auth/logout').set('Origin', ORIGIN);
    expect(res.status).toBe(401);
  });
});

describe('POST /auth/password', () => {
  it('cambia la contraseña, cierra las demás sesiones y mantiene la actual con otra cookie', async () => {
    await newUser('student', STUDENT);
    const other = await signIn(STUDENT);
    const current = await signIn(STUDENT);

    const res = await changePassword(current, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(res.status).toBe(200);
    const renewed = sessionCookie(res);
    expect(renewed).not.toBe(current.cookie);
    expect((await me(other.cookie)).status).toBe(401);
    expect((await me(current.cookie)).status).toBe(401);
    expect((await me(renewed)).status).toBe(200);
    expect((await me(renewed)).body).toMatchObject({
      csrfToken: (res.body as { csrfToken: string }).csrfToken,
    });

    await signIn(STUDENT, NEW_PASSWORD);
    const old = await request(app)
      .post('/api/v1/auth/login')
      .set('Origin', ORIGIN)
      .send({ email: STUDENT, password: PASSWORD });
    expect(old.status).toBe(401);
  });

  it.each([
    ['corta', 'PASSWORD_TOO_SHORT'],
    ['x'.repeat(129), 'PASSWORD_TOO_LONG'],
    [PWNED, 'PASSWORD_PWNED'],
  ])('rechaza una contraseña nueva que no cumple la política (%s)', async (newPassword, code) => {
    await newUser('student', STUDENT);
    const session = await signIn(STUDENT);
    const res = await changePassword(session, { currentPassword: PASSWORD, newPassword });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe(code);
    expect((await me(session.cookie)).status).toBe(200);
  });

  it('contraseña actual incorrecta → 400; tras 5 fallos → 429 aunque acierte', async () => {
    await newUser('student', STUDENT);
    const session = await signIn(STUDENT);
    const wrong = { currentPassword: 'no es la buena', newPassword: NEW_PASSWORD };
    for (let i = 0; i < 5; i++) {
      const res = await changePassword(session, wrong);
      expect(res.status).toBe(400);
      expect(errorOf(res).code).toBe('WRONG_CURRENT_PASSWORD');
    }
    const blocked = await changePassword(session, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('cuerpo no válido → 400 y sin sesión → 401', async () => {
    await newUser('student', STUDENT);
    const session = await signIn(STUDENT);
    const invalid = await changePassword(session, { newPassword: NEW_PASSWORD });
    expect(errorOf(invalid).code).toBe('VALIDATION_ERROR');

    const anonymous = await request(app)
      .post('/api/v1/auth/password')
      .set('Origin', ORIGIN)
      .send({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
    expect(anonymous.status).toBe(401);
  });
});
