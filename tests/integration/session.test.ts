import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/create-app.js';
import { createLogger } from '../../src/lib/logger.js';
import { loadSession, requireAuth, SESSION_COOKIE } from '../../src/modules/auth/middleware.js';
import { Session } from '../../src/modules/auth/session.model.js';
import {
  createSession,
  resolveSession,
  revokeAllSessions,
  revokeSession,
  SESSION_POLICY,
} from '../../src/modules/auth/session.service.js';
import { User, type Role } from '../../src/modules/users/model.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

const PEPPER = 'p'.repeat(32);
const START = new Date('2026-12-07T08:00:00Z');
const at = (ms: number) => () => new Date(START.getTime() + ms);
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

async function newUser(role: Role, status: 'active' | 'disabled' = 'active') {
  const domain = role === 'student' ? 'alu.edu.gva.es' : 'edu.gva.es';
  return User.create({
    name: 'Persona Inventada',
    email: `${role}.${String(Math.random()).slice(2)}@${domain}`,
    role,
    status,
    passwordHash: '$argon2id$hash-inventado',
  });
}

describe('sesiones (T010)', () => {
  beforeAll(async () => {
    await startTestDb();
    await Session.syncIndexes();
  }, 120_000);
  afterAll(stopTestDb);
  beforeEach(clearTestDb);

  it('guarda solo el hash del token y devuelve el usuario sin datos sensibles', async () => {
    const user = await newUser('student');
    const { token, csrfToken } = await createSession(user, { pepper: PEPPER, now: at(0) });
    const stored = await Session.findOne();
    expect(stored?.tokenHash).not.toBe(token);
    expect(JSON.stringify(stored)).not.toContain(token);

    const session = await resolveSession(token, { pepper: PEPPER, now: at(MIN) });
    expect(session?.user).toEqual({
      id: user._id,
      role: 'student',
      name: user.name,
      email: user.email,
      locale: 'es',
      headOfStudies: false,
      legacyManager: false,
    });
    expect(session?.csrfToken).toBe(csrfToken);
  });

  it('un token desconocido o con otro pepper no da acceso', async () => {
    const user = await newUser('student');
    const { token } = await createSession(user, { pepper: PEPPER });
    expect(await resolveSession('inventado', { pepper: PEPPER })).toBeNull();
    expect(await resolveSession(token, { pepper: 'q'.repeat(32) })).toBeNull();
  });

  it('alumnado: caduca a los 30 días aunque se use a diario', async () => {
    const user = await newUser('student');
    const { token, expiresAt } = await createSession(user, { pepper: PEPPER, now: at(0) });
    expect(expiresAt.getTime() - START.getTime()).toBe(SESSION_POLICY.student.absoluteMs);
    for (let day = 1; day < 30; day++) {
      expect(await resolveSession(token, { pepper: PEPPER, now: at(day * DAY) })).not.toBeNull();
    }
    expect(await resolveSession(token, { pepper: PEPPER, now: at(30 * DAY) })).toBeNull();
    expect(await Session.countDocuments()).toBe(0);
  });

  it('alumnado: caduca tras 7 días sin actividad', async () => {
    const user = await newUser('student');
    const { token } = await createSession(user, { pepper: PEPPER, now: at(0) });
    expect(await resolveSession(token, { pepper: PEPPER, now: at(7 * DAY - MIN) })).not.toBeNull();
    expect(await resolveSession(token, { pepper: PEPPER, now: at(14 * DAY - MIN) })).toBeNull();
  });

  it('profesorado: 30 minutos de inactividad y 12 horas como máximo', async () => {
    const teacher = await newUser('teacher');
    const idle = await createSession(teacher, { pepper: PEPPER, now: at(0) });
    expect(await resolveSession(idle.token, { pepper: PEPPER, now: at(31 * MIN) })).toBeNull();

    const active = await createSession(teacher, { pepper: PEPPER, now: at(0) });
    for (let m = 20; m < 12 * 60; m += 20) {
      expect(
        await resolveSession(active.token, { pepper: PEPPER, now: at(m * MIN) }),
      ).not.toBeNull();
    }
    expect(
      await resolveSession(active.token, { pepper: PEPPER, now: at(12 * 60 * MIN) }),
    ).toBeNull();
  });

  it('no reescribe la actividad en cada petición (como mucho una vez por minuto)', async () => {
    const user = await newUser('student');
    const { token } = await createSession(user, { pepper: PEPPER, now: at(0) });
    await resolveSession(token, { pepper: PEPPER, now: at(30_000) });
    expect((await Session.findOne())?.lastSeenAt.getTime()).toBe(START.getTime());
    await resolveSession(token, { pepper: PEPPER, now: at(MIN) });
    expect((await Session.findOne())?.lastSeenAt.getTime()).toBe(START.getTime() + MIN);
  });

  it('un usuario desactivado o borrado pierde sus sesiones', async () => {
    const user = await newUser('student');
    const { token } = await createSession(user, { pepper: PEPPER });
    await User.updateOne({ _id: user._id }, { status: 'disabled' });
    expect(await resolveSession(token, { pepper: PEPPER })).toBeNull();

    const other = await newUser('student');
    const second = await createSession(other, { pepper: PEPPER });
    await other.deleteOne();
    expect(await resolveSession(second.token, { pepper: PEPPER })).toBeNull();
  });

  it('cerrar sesión borra solo esa sesión; el cierre global borra todas', async () => {
    const user = await newUser('student');
    const a = await createSession(user, { pepper: PEPPER });
    const b = await createSession(user, { pepper: PEPPER });
    await revokeSession(a.token, { pepper: PEPPER });
    expect(await resolveSession(a.token, { pepper: PEPPER })).toBeNull();
    expect(await resolveSession(b.token, { pepper: PEPPER })).not.toBeNull();

    // Al cambiar la contraseña o el rol se llama al cierre global.
    const c = await createSession(user, { pepper: PEPPER });
    await revokeAllSessions(user._id);
    expect(await resolveSession(b.token, { pepper: PEPPER })).toBeNull();
    expect(await resolveSession(c.token, { pepper: PEPPER })).toBeNull();
  });

  describe('middleware loadSession', () => {
    function app() {
      const router = express.Router();
      router.use(loadSession({ pepper: PEPPER }));
      router.get('/yo', requireAuth, (req, res) => res.json({ role: req.auth?.user.role }));
      return createApp({ logger: createLogger({ level: 'silent' }), extraRoutes: router });
    }

    it('carga la sesión desde la cookie', async () => {
      const user = await newUser('teacher');
      const { token } = await createSession(user, { pepper: PEPPER });
      const res = await request(app())
        .get('/api/v1/yo')
        .set('Cookie', `${SESSION_COOKIE}=${token}`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ role: 'teacher' });
    });

    it('con una cookie no válida responde 401 y borra la cookie', async () => {
      const res = await request(app())
        .get('/api/v1/yo')
        .set('Cookie', `${SESSION_COOKIE}=inventado`);
      expect(res.status).toBe(401);
      expect(String(res.headers['set-cookie'])).toContain(`${SESSION_COOKIE}=;`);
    });

    it('sin cookie responde 401', async () => {
      expect((await request(app()).get('/api/v1/yo')).status).toBe(401);
    });
  });
});
