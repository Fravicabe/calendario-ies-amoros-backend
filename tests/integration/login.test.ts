import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import {
  attemptLimit,
  checkLimit,
  consumeLimit,
  decrementLimit,
  RATE_LIMITS,
  resetLimit,
  type RateLimitRule,
} from '../../src/lib/rate-limit.js';
import { login, loginLimitKeys, type LoginInput } from '../../src/modules/auth/login.service.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { resolveSession } from '../../src/modules/auth/session.service.js';
import { User } from '../../src/modules/users/model.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const PEPPER = 'p'.repeat(32);
const START = new Date('2026-12-07T08:00:00Z');
const MIN = 60_000;
const at = (ms: number) => () => new Date(START.getTime() + ms);
const PASSWORD = 'frase inventada para pruebas';
const EMAIL = 'alumna.inventada@alu.edu.gva.es';
const IP = '203.0.113.10'; // Rango reservado para documentación (RFC 5737).

let passwordHash: string;

async function newUser(
  status: 'active' | 'invited' | 'disabled' = 'active',
  email = EMAIL,
): Promise<void> {
  await User.create({
    name: 'Alumna Inventada',
    email,
    role: 'student',
    status,
    ...(status === 'invited' ? {} : { passwordHash }),
  });
}

/** Ejecuta el login y devuelve el AppError que lanza (falla si no lanza ninguno). */
async function loginError(input: Partial<LoginInput>, now = at(0)): Promise<AppError> {
  const error = await login(
    { email: EMAIL, password: PASSWORD, ip: IP, ...input },
    {
      pepper: PEPPER,
      now,
    },
  ).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

const publicView = (e: AppError) => ({
  status: e.status,
  code: e.code,
  message: e.message,
  headers: e.headers,
});

beforeAll(async () => {
  await startTestDb();
  await Promise.all([RateLimit.syncIndexes(), Session.syncIndexes(), User.syncIndexes()]);
  passwordHash = await hashPassword(PASSWORD);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('contadores de intentos en MongoDB (T015)', () => {
  const rule: RateLimitRule = { limit: 3, windowMs: 10 * MIN };
  const now = START;

  it('cuenta intentos y bloquea al llegar al límite, con el tiempo de espera', async () => {
    expect(await checkLimit('k', rule, now)).toEqual({ limited: false, retryAfterSeconds: 0 });
    expect((await consumeLimit('k', rule, now)).count).toBe(1);
    expect((await consumeLimit('k', rule, new Date(now.getTime() + MIN))).count).toBe(2);
    expect((await checkLimit('k', rule, now)).limited).toBe(false);
    expect((await consumeLimit('k', rule, now)).count).toBe(3);
    expect(await checkLimit('k', rule, new Date(now.getTime() + 4 * MIN))).toEqual({
      limited: true,
      retryAfterSeconds: 6 * 60,
    });
  });

  it('la ventana no se alarga con cada intento y al caducar empieza otra', async () => {
    for (let i = 0; i < 3; i++) await consumeLimit('k', rule, new Date(now.getTime() + i * MIN));
    const end = new Date(now.getTime() + 10 * MIN);
    expect((await checkLimit('k', rule, end)).limited).toBe(false);
    expect(await consumeLimit('k', rule, end)).toEqual({
      count: 1,
      resetAt: new Date(end.getTime() + 10 * MIN),
    });
  });

  it('es atómico: intentos simultáneos no se pierden', async () => {
    await Promise.all(Array.from({ length: 10 }, () => consumeLimit('k', rule, now)));
    const entry = await RateLimit.findOne({ key: 'k' }).lean();
    expect(entry?.count).toBe(10);
    expect(await RateLimit.countDocuments()).toBe(1);
  });

  it('attemptLimit suma antes de comprobar y avisa al pasarse, sin alargar la ventana', async () => {
    for (let i = 0; i < rule.limit; i++) {
      expect(await attemptLimit('k', rule, now)).toEqual({ limited: false, retryAfterSeconds: 0 });
    }
    expect(await attemptLimit('k', rule, new Date(now.getTime() + 4 * MIN))).toEqual({
      limited: true,
      retryAfterSeconds: 6 * 60,
    });
    // Al caducar la ventana vuelve a dejar pasar.
    expect((await attemptLimit('k', rule, new Date(now.getTime() + 10 * MIN))).limited).toBe(false);
  });

  it('se puede restar un intento, sin bajar de cero', async () => {
    await consumeLimit('k', rule, now);
    await decrementLimit('k');
    await decrementLimit('k');
    await decrementLimit('no-existe');
    expect((await RateLimit.findOne({ key: 'k' }).lean())?.count).toBe(0);
    expect(await RateLimit.countDocuments()).toBe(1);
  });

  it('cada clave es independiente y se puede reiniciar', async () => {
    await consumeLimit('a', rule, now);
    await consumeLimit('b', rule, now);
    await resetLimit('a');
    expect(await RateLimit.findOne({ key: 'a' })).toBeNull();
    expect(await RateLimit.findOne({ key: 'b' })).not.toBeNull();
  });

  it('MongoDB borra solo los contadores caducados (índice TTL)', async () => {
    const indexes = await RateLimit.collection.indexes();
    expect(indexes.find((i) => i.key.resetAt === 1)?.expireAfterSeconds).toBe(0);
  });

  it('los límites: 5 por cuenta y 60 por IP cada 15 min; 200 invitaciones al día', () => {
    expect(RATE_LIMITS.loginAccount).toEqual({ limit: 5, windowMs: 15 * MIN });
    // Holgado porque el centro entero puede compartir una IP pública (T038).
    expect(RATE_LIMITS.loginIp).toEqual({ limit: 60, windowMs: 15 * MIN });
    expect(RATE_LIMITS.apiRequestsPerIp).toEqual({ limit: 600, windowMs: MIN });
    expect(RATE_LIMITS.invitationsPerTeacher).toEqual({ limit: 200, windowMs: 24 * 60 * MIN });
  });
});

describe('login (T011)', () => {
  it('con credenciales correctas crea una sesión válida', async () => {
    await newUser();
    const result = await login(
      { email: `  ${EMAIL.toUpperCase()} `, password: PASSWORD, ip: IP },
      { pepper: PEPPER, now: at(0) },
    );
    expect(result.user).toMatchObject({ role: 'student', email: EMAIL, name: 'Alumna Inventada' });
    expect(JSON.stringify(result)).not.toContain(passwordHash);
    const session = await resolveSession(result.token, { pepper: PEPPER, now: at(MIN) });
    expect(session?.csrfToken).toBe(result.csrfToken);
  });

  it('sin reloj inyectado usa la hora actual', async () => {
    await newUser();
    await expect(
      login({ email: EMAIL, password: PASSWORD, ip: IP }, { pepper: PEPPER }),
    ).resolves.toMatchObject({ user: { email: EMAIL } });
  });

  it('no revela si el correo existe: mismo error en todos los casos de fallo', async () => {
    await newUser('active');
    await newUser('invited', 'invitada.inventada@alu.edu.gva.es');
    await newUser('disabled', 'desactivada.inventada@alu.edu.gva.es');

    const errors = [
      await loginError({ password: 'contraseña equivocada' }),
      await loginError({ email: 'no.existe@alu.edu.gva.es' }),
      await loginError({ email: 'invitada.inventada@alu.edu.gva.es' }),
      await loginError({ email: 'desactivada.inventada@alu.edu.gva.es' }),
    ].map(publicView);

    expect(errors[0]).toEqual({
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Correo o contraseña incorrectos',
      headers: {},
    });
    for (const e of errors) expect(e).toEqual(errors[0]);
    expect(await Session.countDocuments()).toBe(0);
  });

  it('bloquea la cuenta tras 5 fallos, aunque luego acierte, hasta que pasan 15 min', async () => {
    await newUser();
    for (let i = 0; i < 5; i++) await loginError({ password: 'mal' }, at(i * MIN));

    const blocked = await loginError({}, at(5 * MIN));
    expect(publicView(blocked)).toEqual({
      status: 429,
      code: 'TOO_MANY_ATTEMPTS',
      message: 'Demasiados intentos. Espera unos minutos y vuelve a probar',
      headers: { 'Retry-After': String(10 * 60) },
    });
    expect(await Session.countDocuments()).toBe(0);

    await expect(
      login({ email: EMAIL, password: PASSWORD, ip: IP }, { pepper: PEPPER, now: at(15 * MIN) }),
    ).resolves.toMatchObject({ user: { email: EMAIL } });
  });

  it('una cuenta inexistente se bloquea igual que una real (sin enumeración)', async () => {
    const ghost = { email: 'fantasma.inventado@alu.edu.gva.es' };
    for (let i = 0; i < 5; i++) await loginError(ghost);
    expect((await loginError(ghost)).code).toBe('TOO_MANY_ATTEMPTS');
  });

  it('un acierto reinicia el contador de la cuenta', async () => {
    await newUser();
    for (let i = 0; i < 4; i++) await loginError({ password: 'mal' });
    await login({ email: EMAIL, password: PASSWORD, ip: IP }, { pepper: PEPPER, now: at(0) });
    for (let i = 0; i < 4; i++) await loginError({ password: 'mal' });
    await expect(
      login({ email: EMAIL, password: PASSWORD, ip: IP }, { pepper: PEPPER, now: at(0) }),
    ).resolves.toBeDefined();
  });

  it('bloquea la IP tras agotar sus fallos con cuentas distintas; otra IP sigue entrando', async () => {
    await newUser();
    for (let i = 0; i < RATE_LIMITS.loginIp.limit; i++) {
      await loginError({ email: `prueba${String(i)}@alu.edu.gva.es` });
    }

    expect((await loginError({})).code).toBe('TOO_MANY_ATTEMPTS');
    await expect(
      login(
        { email: EMAIL, password: PASSWORD, ip: '198.51.100.7' },
        { pepper: PEPPER, now: at(0) },
      ),
    ).resolves.toBeDefined();
  });

  it('intentos simultáneos no se saltan el límite (T038)', async () => {
    await newUser();
    const attempts = 12;
    const errors = await Promise.all(
      Array.from({ length: attempts }, () => loginError({ password: 'mal' })),
    );
    const codes = errors.map((e) => e.code);
    // Solo se llegan a comprobar 5 contraseñas; el resto, 429 sin mirarla.
    expect(codes.filter((c) => c === 'INVALID_CREDENTIALS')).toHaveLength(
      RATE_LIMITS.loginAccount.limit,
    );
    expect(codes.filter((c) => c === 'TOO_MANY_ATTEMPTS')).toHaveLength(
      attempts - RATE_LIMITS.loginAccount.limit,
    );
  });

  it('los aciertos no gastan intentos de la IP', async () => {
    await newUser();
    for (let i = 0; i < 3; i++) {
      await login({ email: EMAIL, password: PASSWORD, ip: IP }, { pepper: PEPPER, now: at(0) });
    }
    const keys = loginLimitKeys(EMAIL, IP, PEPPER);
    expect((await RateLimit.findOne({ key: keys.ip }).lean())?.count).toBe(0);
  });

  it('los contadores no guardan correos ni IPs en claro', async () => {
    await loginError({ password: 'mal' });
    const keys = loginLimitKeys(EMAIL, IP, PEPPER);
    const stored = await RateLimit.find().lean();
    expect(stored.map((s) => s.key).sort()).toEqual([keys.account, keys.ip].sort());
    const dump = JSON.stringify(stored);
    expect(dump).not.toContain(EMAIL);
    expect(dump).not.toContain(IP);
  });
});
