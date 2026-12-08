import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { stepAt, totpCode } from '../../src/modules/auth/totp.js';
import { User, type Role } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, ORIGIN } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const PASSWORD = 'frase inventada para pruebas';
const { app } = buildApi();
let passwordHash: string;
let counter = 0;

async function staff(role: Role = 'teacher') {
  counter += 1;
  const domain = role === 'student' ? 'alu.edu.gva.es' : 'edu.gva.es';
  return User.create({
    name: `Persona ${role}`,
    email: `${role}.2fa.${String(counter)}@${domain}`,
    role,
    status: 'active',
    passwordHash,
  });
}

/** Código de la aplicación `offset` pasos de 30 s después de ahora. */
const codeFor = (secret: string, offset = 0) => totpCode(secret, stepAt(new Date()) + offset);

const login = (email: string, extra: Record<string, unknown> = {}) =>
  request(app)
    .post('/api/v1/auth/login')
    .set('Origin', ORIGIN)
    .send({ email, password: PASSWORD, ...extra });

/** Activa el doble factor y devuelve la clave y los códigos de recuperación. */
async function enable(user: Awaited<ReturnType<typeof staff>>) {
  const client = await clientFor(app, user);
  const setup = await client.post('/auth/2fa/setup', { password: PASSWORD });
  expect(setup.status).toBe(200);
  const { secret, otpauthUri } = setup.body as { secret: string; otpauthUri: string };
  expect(otpauthUri).toContain(`secret=${secret}`);
  const res = await client.post('/auth/2fa/enable', { code: codeFor(secret) });
  expect(res.status).toBe(200);
  return { client, secret, recoveryCodes: (res.body as { recoveryCodes: string[] }).recoveryCodes };
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
  passwordHash = await hashPassword(PASSWORD);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);
afterEach(() => {
  vi.restoreAllMocks();
});

describe('activar la verificación en dos pasos', () => {
  it('el profesorado la activa con su contraseña y un código; el secreto se guarda cifrado', async () => {
    const teacher = await staff();
    const client = await clientFor(app, teacher);
    expect((await client.get('/auth/2fa')).body).toEqual({ enabled: false, recoveryCodesLeft: 0 });

    const { secret, recoveryCodes } = await enable(teacher);
    expect(recoveryCodes).toHaveLength(8);
    expect((await client.get('/auth/2fa')).body).toEqual({ enabled: true, recoveryCodesLeft: 8 });

    const stored = await User.findById(teacher._id).select('+totp').lean();
    const raw = JSON.stringify(stored?.totp);
    expect(raw).not.toContain(secret);
    for (const code of recoveryCodes) expect(raw).not.toContain(code);
    // Nunca sale por la API.
    const me = await client.get('/auth/me');
    expect(JSON.stringify(me.body)).not.toContain('totp');
  });

  it('contraseña incorrecta, alumnado, código incorrecto y doble activación', async () => {
    const teacher = await staff();
    const client = await clientFor(app, teacher);
    const wrong = await client.post('/auth/2fa/setup', { password: 'no es la buena' });
    expect([wrong.status, errorOf(wrong).code]).toEqual([400, 'WRONG_CURRENT_PASSWORD']);

    const student = await clientFor(app, await staff('student'));
    expect((await student.post('/auth/2fa/setup', { password: PASSWORD })).status).toBe(403);

    expect((await client.post('/auth/2fa/enable', { code: '123456' })).status).toBe(409);
    const setup = await client.post('/auth/2fa/setup', { password: PASSWORD });
    const { secret } = setup.body as { secret: string };
    const bad = await client.post('/auth/2fa/enable', { code: codeFor(secret, 5) });
    expect([bad.status, errorOf(bad).code]).toEqual([400, 'INVALID_CODE']);
    expect((await client.post('/auth/2fa/enable', { code: codeFor(secret) })).status).toBe(200);
    const again = await client.post('/auth/2fa/setup', { password: PASSWORD });
    expect([again.status, errorOf(again).code]).toEqual([409, 'TWO_FACTOR_ENABLED']);
  });

  it('cuerpos no válidos → 400', async () => {
    const client = await clientFor(app, await staff());
    expect((await client.post('/auth/2fa/setup', {})).status).toBe(400);
    expect((await client.post('/auth/2fa/enable', { code: { $ne: null } })).status).toBe(400);
    expect((await client.post('/auth/2fa/enable', { code: '12345' })).status).toBe(400);
  });
});

describe('entrar con verificación en dos pasos', () => {
  it('sin código pide el código; con uno bueno entra; el mismo código no vale dos veces', async () => {
    const teacher = await staff();
    const { secret } = await enable(teacher);

    const noCode = await login(teacher.email);
    expect([noCode.status, errorOf(noCode).code]).toEqual([401, 'TWO_FACTOR_REQUIRED']);
    expect(noCode.headers['set-cookie']).toBeUndefined();

    const wrong = await login(teacher.email, { code: codeFor(secret, 5) });
    expect([wrong.status, errorOf(wrong).code]).toEqual([401, 'INVALID_CODE']);
    expect(wrong.headers['set-cookie']).toBeUndefined();

    // El código del paso actual se gastó al activar: el siguiente sí vale.
    const replay = await login(teacher.email, { code: codeFor(secret) });
    expect(replay.status).toBe(401);
    const ok = await login(teacher.email, { code: codeFor(secret, 1) });
    expect(ok.status).toBe(200);
    const again = await login(teacher.email, { code: codeFor(secret, 1) });
    expect([again.status, errorOf(again).code]).toEqual([401, 'INVALID_CODE']);
  });

  it('una contraseña incorrecta no revela si la cuenta tiene doble factor', async () => {
    const teacher = await staff();
    await enable(teacher);
    const res = await login(teacher.email, { password: 'no es la buena' });
    expect([res.status, errorOf(res).code]).toEqual([401, 'INVALID_CREDENTIALS']);
  });

  it('un código de recuperación entra una sola vez', async () => {
    const teacher = await staff();
    const { client, recoveryCodes } = await enable(teacher);
    const code = recoveryCodes[0] ?? '';
    expect((await login(teacher.email, { code: code.toUpperCase() })).status).toBe(200);
    expect((await login(teacher.email, { code })).status).toBe(401);
    expect((await client.get('/auth/2fa')).body).toEqual({ enabled: true, recoveryCodesLeft: 7 });
  });

  it('los códigos tienen su propio límite: 5 fallos cada 15 minutos', async () => {
    const teacher = await staff();
    const { secret } = await enable(teacher);
    const results = await Promise.all(
      Array.from({ length: 8 }, () => login(teacher.email, { code: '000000' })),
    );
    expect(results.filter((r) => r.status === 429).length).toBeGreaterThanOrEqual(3);
    // Bloqueado: ni el código bueno entra hasta que pase la ventana.
    expect((await login(teacher.email, { code: codeFor(secret, 1) })).status).toBe(429);
  });

  it('activarla también tiene límite: 5 contraseñas o 5 códigos fallidos', async () => {
    const teacher = await staff();
    const client = await clientFor(app, teacher);
    for (let i = 0; i < 5; i += 1) {
      const res = await client.post('/auth/2fa/setup', { password: 'otra frase cualquiera' });
      expect(errorOf(res).code).toBe('WRONG_CURRENT_PASSWORD');
    }
    const blockedPassword = await client.post('/auth/2fa/setup', { password: PASSWORD });
    expect([blockedPassword.status, errorOf(blockedPassword).code]).toEqual([
      429,
      'TOO_MANY_ATTEMPTS',
    ]);

    const other = await clientFor(app, await staff());
    const setup = await other.post('/auth/2fa/setup', { password: PASSWORD });
    const { secret } = setup.body as { secret: string };
    for (let i = 0; i < 5; i += 1) {
      const res = await other.post('/auth/2fa/enable', { code: '000000' });
      expect(errorOf(res).code).toBe('INVALID_CODE');
    }
    const blockedCode = await other.post('/auth/2fa/enable', { code: codeFor(secret) });
    expect([blockedCode.status, errorOf(blockedCode).code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
  });

  it('el límite de códigos es el mismo al desactivar y al entrar', async () => {
    const teacher = await staff();
    const { client, secret } = await enable(teacher);
    for (let i = 0; i < 5; i += 1) {
      const res = await client.post('/auth/2fa/disable', { password: PASSWORD, code: '000000' });
      expect(errorOf(res).code).toBe('INVALID_CODE');
    }
    const blocked = await client.post('/auth/2fa/disable', {
      password: PASSWORD,
      code: codeFor(secret, 1),
    });
    expect([blocked.status, errorOf(blocked).code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
    // Con la contraseña buena y un código bueno, el acceso también espera a que pase la ventana.
    const res = await login(teacher.email, { code: codeFor(secret, 1) });
    expect([res.status, errorOf(res).code]).toEqual([429, 'TOO_MANY_ATTEMPTS']);
  });

  it('si otra pestaña empieza de nuevo a mitad de la activación, no activa la clave vieja', async () => {
    const teacher = await staff();
    const client = await clientFor(app, teacher);
    const setup = await client.post('/auth/2fa/setup', { password: PASSWORD });
    const { secret } = setup.body as { secret: string };
    const realUpdate = User.updateOne.bind(User);
    vi.spyOn(User, 'updateOne').mockImplementationOnce(((
      filter: Parameters<typeof User.updateOne>[0],
      update: Parameters<typeof User.updateOne>[1],
    ) =>
      User.collection
        .updateOne({ _id: teacher._id }, { $set: { 'totp.secretEnc': 'clave-de-otra-pestaña' } })
        .then(() => realUpdate(filter, update))) as never);
    const res = await client.post('/auth/2fa/enable', { code: codeFor(secret) });
    expect([res.status, errorOf(res).code]).toEqual([409, 'TWO_FACTOR_NOT_PENDING']);
    expect((await client.get('/auth/2fa')).body).toEqual({ enabled: false, recoveryCodesLeft: 0 });
  });

  it('sin doble factor se entra como siempre, aunque se envíe un código', async () => {
    const teacher = await staff();
    expect((await login(teacher.email)).status).toBe(200);
    expect((await login(teacher.email, { code: '123456' })).status).toBe(200);
  });
});

describe('desactivar y reiniciar', () => {
  it('desactivarla pide la contraseña y un código', async () => {
    const teacher = await staff();
    const { client, secret } = await enable(teacher);
    const noCode = await client.post('/auth/2fa/disable', {
      password: PASSWORD,
      code: codeFor(secret, 5),
    });
    expect([noCode.status, errorOf(noCode).code]).toEqual([400, 'INVALID_CODE']);
    const ok = await client.post('/auth/2fa/disable', {
      password: PASSWORD,
      code: codeFor(secret, 1),
    });
    expect(ok.status).toBe(204);
    expect((await login(teacher.email)).status).toBe(200);
    const again = await client.post('/auth/2fa/disable', {
      password: PASSWORD,
      code: codeFor(secret, 1),
    });
    expect([again.status, errorOf(again).code]).toEqual([409, 'TWO_FACTOR_DISABLED']);
  });

  it('la administración la quita a quien perdió el móvil; nadie más puede', async () => {
    const teacher = await staff();
    await enable(teacher);
    const other = await clientFor(app, await staff('teacher'));
    expect((await other.delete(`/users/${teacher._id.toString()}/2fa`)).status).toBe(403);

    const admin = await clientFor(app, await staff('admin'));
    expect((await admin.delete(`/users/${teacher._id.toString()}/2fa`)).status).toBe(204);
    expect((await login(teacher.email)).status).toBe(200);

    const student = await staff('student');
    expect((await admin.delete(`/users/${student._id.toString()}/2fa`)).status).toBe(404);
    expect((await admin.delete('/users/665f0000000000000000ffff/2fa')).status).toBe(404);
  });
});
