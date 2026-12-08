import express from 'express';
import request from 'supertest';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../../src/create-app.js';
import { createLogger } from '../../../src/lib/logger.js';
import {
  clearSessionCookie,
  csrfProtection,
  readCookie,
  requireAuth,
  setSessionCookie,
} from '../../../src/modules/auth/middleware.js';

const ORIGIN = 'https://calendario.example.test';
const CSRF = 'token-csrf-inventado';

/** App de prueba: `x-test-auth: 1` simula una sesión ya cargada. */
function app() {
  const router = express.Router();
  router.use((req, _res, next) => {
    if (req.headers['x-test-auth']) {
      req.auth = {
        token: 't',
        csrfToken: CSRF,
        expiresAt: new Date(),
        user: {
          id: new Types.ObjectId(),
          role: 'student',
          headOfStudies: false,
          legacyManager: false,
          name: 'A',
          email: 'a@alu.edu.gva.es',
          locale: 'es',
        },
      };
    }
    next();
  });
  router.use(csrfProtection(ORIGIN));
  router.get('/leer', (_req, res) => res.json({ ok: true }));
  router.post('/cambiar', (_req, res) => res.json({ ok: true }));
  router.get('/privado', requireAuth, (_req, res) => res.json({ ok: true }));
  router.get('/entrar', (_req, res) => {
    setSessionCookie(res, 'token-inventado', new Date(Date.now() + 60_000));
    res.json({});
  });
  router.get('/salir', (_req, res) => {
    clearSessionCookie(res);
    res.json({});
  });
  return createApp({ logger: createLogger({ level: 'silent' }), extraRoutes: router });
}

describe('readCookie', () => {
  it('encuentra la cookie pedida entre varias', () => {
    expect(readCookie('a=1; __Host-sid=abc; b=2', '__Host-sid')).toBe('abc');
    expect(readCookie('a=1', '__Host-sid')).toBeUndefined();
    expect(readCookie('=raro; sin-igual', '__Host-sid')).toBeUndefined();
    expect(readCookie(undefined, '__Host-sid')).toBeUndefined();
  });
});

describe('cookie de sesión', () => {
  it('es __Host-, HttpOnly, Secure y SameSite=Lax', async () => {
    const res = await request(app()).get('/api/v1/entrar');
    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toMatch(/^__Host-sid=token-inventado;/);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/');
    expect(cookie).not.toContain('Domain');
  });

  it('se borra al cerrar sesión', async () => {
    const res = await request(app()).get('/api/v1/salir');
    expect(String(res.headers['set-cookie'])).toMatch(/__Host-sid=;.*Expires=Thu, 01 Jan 1970/);
  });
});

describe('protección CSRF', () => {
  it('las lecturas no necesitan origen ni token', async () => {
    expect((await request(app()).get('/api/v1/leer')).status).toBe(200);
  });

  it('rechaza una escritura sin origen o desde otro dominio', async () => {
    const sin = await request(app()).post('/api/v1/cambiar');
    expect(sin.status).toBe(403);
    expect((sin.body as { error: { code: string } }).error.code).toBe('CSRF_ORIGIN');
    const ajeno = await request(app())
      .post('/api/v1/cambiar')
      .set('Origin', 'https://atacante.example.test');
    expect(ajeno.status).toBe(403);
    const referer = await request(app()).post('/api/v1/cambiar').set('Referer', 'no es una url');
    expect(referer.status).toBe(403);
  });

  it('acepta el origen del frontend por Origin o por Referer', async () => {
    const porOrigin = await request(app()).post('/api/v1/cambiar').set('Origin', ORIGIN);
    expect(porOrigin.status).toBe(200);
    const porReferer = await request(app())
      .post('/api/v1/cambiar')
      .set('Referer', `${ORIGIN}/calendario`);
    expect(porReferer.status).toBe(200);
  });

  it('con sesión exige el token CSRF correcto', async () => {
    const base = () =>
      request(app()).post('/api/v1/cambiar').set('Origin', ORIGIN).set('x-test-auth', '1');
    const sin = await base();
    expect(sin.status).toBe(403);
    expect((sin.body as { error: { code: string } }).error.code).toBe('CSRF_TOKEN');
    expect((await base().set('X-CSRF-Token', 'otro')).status).toBe(403);
    expect((await base().set('X-CSRF-Token', CSRF)).status).toBe(200);
  });
});

describe('requireAuth', () => {
  it('sin sesión responde 401 UNAUTHENTICATED', async () => {
    const res = await request(app()).get('/api/v1/privado');
    expect(res.status).toBe(401);
    expect((res.body as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
    expect((await request(app()).get('/api/v1/privado').set('x-test-auth', '1')).status).toBe(200);
  });
});
