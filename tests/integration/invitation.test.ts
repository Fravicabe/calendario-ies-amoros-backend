import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import { MemoryMailer, type Mailer } from '../../src/lib/mailer.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { RATE_LIMITS } from '../../src/lib/rate-limit.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import {
  activateAccount,
  createInvitation,
  INVITATION_TTL_MS,
  invitationLimitKey,
} from '../../src/modules/auth/invitation.service.js';
import { login } from '../../src/modules/auth/login.service.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { resolveSession } from '../../src/modules/auth/session.service.js';
import { User } from '../../src/modules/users/model.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const PEPPER = 'p'.repeat(32);
const ORIGIN = 'https://calendario.example.test';
const START = new Date('2026-12-07T08:00:00Z');
const at = (ms: number) => () => new Date(START.getTime() + ms);
const PASSWORD = 'frase inventada para activar';
const PWNED_SUFFIX = '7007634673A1EFA39E912C8BAE68B7D1B37'; // 'contraseña filtrada inventada'
const teacherId = new Types.ObjectId();

const hibp = vi.fn<typeof fetch>(() => Promise.resolve(new Response(`${PWNED_SUFFIX}:3`)));
const logger = { warn: vi.fn() };

function deps(mailer: Mailer = new MemoryMailer(), now = at(0)) {
  return { pepper: PEPPER, appOrigin: ORIGIN, mailer, logger, now, fetch: hibp };
}

async function invitedStudent(status: 'invited' | 'disabled' = 'invited') {
  return User.create({
    name: 'Alumna Invitada',
    email: `invitada.${String(Math.random()).slice(2)}@alu.edu.gva.es`,
    role: 'student',
    status,
    locale: 'ca-valencia',
  });
}

const tokenOf = (link: string) => link.split('#')[1] ?? '';

async function errorOf(promise: Promise<unknown>): Promise<AppError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppError);
  return error as AppError;
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    Invitation.syncIndexes(),
    User.syncIndexes(),
    Session.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  logger.warn.mockClear();
});

describe('crear invitaciones (T017)', () => {
  it('guarda solo el hash del token y envía el enlace en el idioma del alumno', async () => {
    const user = await invitedStudent();
    const mailer = new MemoryMailer();
    const result = await createInvitation(user, teacherId, deps(mailer));

    expect(result.sent).toBe(true);
    expect(result.link).toMatch(/^https:\/\/calendario\.example\.test\/activar#[0-9a-f]{64}$/);
    expect(result.expiresAt).toEqual(new Date(START.getTime() + INVITATION_TTL_MS));

    const stored = await Invitation.findById(result.invitationId).lean();
    expect(JSON.stringify(stored)).not.toContain(tokenOf(result.link));
    expect(stored).toMatchObject({ userId: user._id, createdBy: teacherId, sentAt: START });

    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe(user.email);
    expect(mailer.sent[0]?.subject).toMatch(/Activa el teu compte/);
    expect(mailer.sent[0]?.text).toContain(result.link);
  });

  it('si el correo falla, la invitación vale igual y no se registra el enlace', async () => {
    const user = await invitedStudent();
    const broken: Mailer = { send: () => Promise.reject(new Error('SMTP caído')) };
    const result = await createInvitation(user, teacherId, deps(broken));

    expect(result.sent).toBe(false);
    expect((await Invitation.findById(result.invitationId).lean())?.sentAt).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain(tokenOf(result.link));
    await expect(
      activateAccount({ token: tokenOf(result.link), password: PASSWORD }, deps()),
    ).resolves.toBeDefined();
  });

  it('cada profesor puede enviar como mucho 200 al día', async () => {
    const user = await invitedStudent();
    await RateLimit.create({
      key: invitationLimitKey(teacherId),
      count: RATE_LIMITS.invitationsPerTeacher.limit,
      resetAt: new Date(START.getTime() + 60 * 60 * 1000),
    });
    const error = await errorOf(createInvitation(user, teacherId, deps()));
    expect(error).toMatchObject({ status: 429, code: 'TOO_MANY_INVITATIONS' });
    expect(error.headers).toEqual({ 'Retry-After': '3600' });
    expect(await Invitation.countDocuments()).toBe(0);

    await expect(createInvitation(user, new Types.ObjectId(), deps())).resolves.toBeDefined();
  });
});

describe('activar la cuenta (T017)', () => {
  async function invite(status: 'invited' | 'disabled' = 'invited') {
    const user = await invitedStudent(status);
    const { link } = await createInvitation(user, teacherId, deps());
    return { user, token: tokenOf(link) };
  }

  it('fija la contraseña, activa la cuenta, gasta el token y abre sesión', async () => {
    const { user, token } = await invite();
    const result = await activateAccount(
      { token, password: PASSWORD },
      deps(undefined, at(60_000)),
    );

    expect(result.user).toMatchObject({
      email: user.email,
      role: 'student',
      locale: 'ca-valencia',
    });
    expect(await resolveSession(result.token, { pepper: PEPPER, now: at(120_000) })).not.toBeNull();
    const stored = await User.findById(user._id).select('+passwordHash').lean();
    expect(stored?.status).toBe('active');
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect((await Invitation.findOne({ userId: user._id }).lean())?.usedAt).toEqual(
      new Date(START.getTime() + 60_000),
    );

    await expect(
      login({ email: user.email, password: PASSWORD, ip: '203.0.113.1' }, { pepper: PEPPER }),
    ).resolves.toBeDefined();
  });

  it('un token ya usado no sirve otra vez', async () => {
    const { token } = await invite();
    await activateAccount({ token, password: PASSWORD }, deps());
    const error = await errorOf(activateAccount({ token, password: PASSWORD }, deps()));
    expect(error).toMatchObject({ status: 400, code: 'INVALID_INVITATION' });
  });

  it('dos activaciones simultáneas con el mismo token: solo una funciona', async () => {
    const { token } = await invite();
    const results = await Promise.allSettled([
      activateAccount({ token, password: PASSWORD }, deps()),
      activateAccount({ token, password: PASSWORD }, deps()),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await Session.countDocuments()).toBe(1);
  });

  it('caduca a los 7 días', async () => {
    const { token } = await invite();
    const error = await errorOf(
      activateAccount({ token, password: PASSWORD }, deps(undefined, at(INVITATION_TTL_MS))),
    );
    expect(error.code).toBe('INVALID_INVITATION');
  });

  it('mismo error con un token inventado o si la cuenta está desactivada', async () => {
    const unknown = await errorOf(
      activateAccount({ token: 'x'.repeat(43), password: PASSWORD }, deps()),
    );
    const { token } = await invite('disabled');
    const disabled = await errorOf(activateAccount({ token, password: PASSWORD }, deps()));
    expect(unknown.message).toBe(disabled.message);
    expect([unknown.code, disabled.code]).toEqual(['INVALID_INVITATION', 'INVALID_INVITATION']);
  });

  it('una contraseña débil se rechaza sin gastar el token', async () => {
    const { user, token } = await invite();
    const short = await errorOf(activateAccount({ token, password: 'corta' }, deps()));
    expect(short.code).toBe('PASSWORD_TOO_SHORT');
    const pwned = await errorOf(
      activateAccount({ token, password: 'contraseña filtrada inventada' }, deps()),
    );
    expect(pwned.code).toBe('PASSWORD_PWNED');
    expect((await User.findById(user._id).lean())?.status).toBe('invited');

    await expect(activateAccount({ token, password: PASSWORD }, deps())).resolves.toBeDefined();
  });

  it('sin reloj inyectado usa la hora actual', async () => {
    const user = await invitedStudent();
    const { link } = await createInvitation(user, teacherId, {
      pepper: PEPPER,
      appOrigin: ORIGIN,
      mailer: new MemoryMailer(),
      logger,
    });
    await expect(
      activateAccount(
        { token: tokenOf(link), password: PASSWORD },
        { pepper: PEPPER, fetch: hibp, logger },
      ),
    ).resolves.toBeDefined();
  });
});
