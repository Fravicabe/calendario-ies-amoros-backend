import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { RATE_LIMITS } from '../../src/lib/rate-limit.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, errorOf, newUser, ORIGIN } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Primera configuración: crear la cuenta de administración inicial. Solo datos inventados.
const SETUP_SECRET = 's'.repeat(40);
const PASSWORD = 'frase inventada para la jefatura';
const { app, mailer } = buildApi({ setupSecret: SETUP_SECRET });
const { app: disabledApp } = buildApi();

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Invitation.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  mailer.sent.length = 0;
});

const admin = {
  secret: SETUP_SECRET,
  name: 'Jefatura Inventada',
  email: 'jefatura.inventada@edu.gva.es',
};
const create = (body: object, target = app) =>
  request(target).post('/api/v1/setup/admin').set('Origin', ORIGIN).send(body);
const status = (target = app) => request(target).get('/api/v1/setup');
const tokenOf = (link: string) => link.split('#')[1] ?? '';
const activate = (link: string) =>
  request(app)
    .post('/api/v1/auth/activate')
    .set('Origin', ORIGIN)
    .send({ token: tokenOf(link), password: PASSWORD });

describe('primera configuración', () => {
  it('está disponible con SETUP_SECRET y sin administración activa', async () => {
    expect((await status()).body).toEqual({ available: true });
    expect((await status(disabledApp)).body).toEqual({ available: false });
  });

  it('sin SETUP_SECRET está desactivada', async () => {
    const res = await create(admin, disabledApp);
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('SETUP_DISABLED');
    expect(await User.countDocuments()).toBe(0);
  });

  it('crea la cuenta y da el enlace sin enviar correo; al activarla se cierra', async () => {
    const res = await create(admin);
    expect(res.status).toBe(201);
    const { link, expiresAt } = res.body as { link: string; expiresAt: string };
    expect(link).toMatch(/^https:\/\/calendario\.example\.test\/activar#[0-9a-f]{64}$/);
    expect(new Date(expiresAt).getTime()).toBeGreaterThan(Date.now());
    expect(mailer.sent).toHaveLength(0);

    const user = await User.findOne({ email: admin.email }).lean();
    expect(user).toMatchObject({ role: 'admin', status: 'invited', locale: 'es' });
    // El enlace no se guarda: solo el hash del token.
    expect(JSON.stringify(await Invitation.find().lean())).not.toContain(tokenOf(link));

    expect((await activate(link)).status).toBe(200);
    expect((await status()).body).toEqual({ available: false });
    const again = await create({ ...admin, email: 'otra.jefatura@edu.gva.es' });
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('SETUP_DONE');
  });

  it('si se pierde el enlace, pedirlo otra vez anula el anterior', async () => {
    const first = (await create(admin)).body as { link: string };
    const second = (await create(admin)).body as { link: string };
    expect(second.link).not.toBe(first.link);
    expect(await User.countDocuments({ role: 'admin' })).toBe(1);

    expect((await activate(first.link)).status).toBe(400);
    expect((await activate(second.link)).status).toBe(200);
  });

  it('con una clave incorrecta no crea nada', async () => {
    const res = await create({ ...admin, secret: 'clave equivocada' });
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('INVALID_SETUP_SECRET');
    expect(await User.countDocuments()).toBe(0);
  });

  it('acepta un correo de alumnado (cuenta provisional), nunca uno externo', async () => {
    const external = await create({ ...admin, email: 'jefatura@gmail.com' });
    expect(external.status).toBe(400);
    const student = await create({ ...admin, email: 'alumno.mantiene@alu.edu.gva.es' });
    expect(student.status).toBe(201);
    expect(await User.findOne({ email: 'alumno.mantiene@alu.edu.gva.es' }).lean()).toMatchObject({
      role: 'admin',
      status: 'invited',
    });
  });

  it('no toma cuentas que ya existen', async () => {
    const teacher = await newUser('teacher');
    const taken = await create({ ...admin, email: teacher.email });
    expect(taken.status).toBe(409);
    expect(errorOf(taken).code).toBe('EMAIL_IN_USE');
    expect((await User.findById(teacher._id).lean())?.role).toBe('teacher');
  });

  it('no funciona si ya hay una cuenta de administración activa', async () => {
    await newUser('admin');
    expect((await status()).body).toEqual({ available: false });
    const res = await create(admin);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('SETUP_DONE');
  });

  it(`limita los intentos a ${String(RATE_LIMITS.setupPerIp.limit)} por IP y hora`, async () => {
    for (let i = 0; i < RATE_LIMITS.setupPerIp.limit; i += 1) {
      expect((await create({ ...admin, secret: `mala ${String(i)}` })).status).toBe(401);
    }
    const blocked = await create(admin);
    expect(blocked.status).toBe(429);
    expect(errorOf(blocked).code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
    expect(await User.countDocuments()).toBe(0);
  });

  it('desde otro origen se rechaza', async () => {
    const res = await request(app)
      .post('/api/v1/setup/admin')
      .set('Origin', 'https://atacante.example.test')
      .send(admin);
    expect(res.status).toBe(403);
  });
});
