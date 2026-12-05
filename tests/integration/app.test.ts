import express from 'express';
import request from 'supertest';
import { Error as MongooseError } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/create-app.js';
import { AppError, type ErrorBody } from '../../src/lib/errors.js';
import { createLogger } from '../../src/lib/logger.js';

const logger = createLogger({ level: 'silent' });

const errorOf = (res: request.Response) => (res.body as ErrorBody).error;

function appWithExtraRoutes(register: (router: express.Router) => void) {
  const router = express.Router();
  register(router);
  return createApp({ logger, extraRoutes: router });
}

describe('GET /api/v1/health', () => {
  it('responde 200 con el estado del servicio', async () => {
    const res = await request(createApp({ logger })).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', service: 'calendario-ies-amoros-backend' });
  });
});

describe('cabeceras de seguridad', () => {
  it('aplica CSP estricta, HSTS, nosniff y no revela la tecnología', async () => {
    const res = await request(createApp({ logger })).get('/api/v1/health');
    expect(res.headers['content-security-policy']).toContain("default-src 'none'");
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('impide que las respuestas de la API se guarden en caché', async () => {
    const res = await request(createApp({ logger })).get('/api/v1/health');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('no habilita CORS', async () => {
    const res = await request(createApp({ logger }))
      .get('/api/v1/health')
      .set('Origin', 'https://atacante.example.test');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('devuelve un identificador de petición', async () => {
    const res = await request(createApp({ logger })).get('/api/v1/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe('errores con forma única { error: { code, message } }', () => {
  it('ruta inexistente → 404 NOT_FOUND', async () => {
    const res = await request(createApp({ logger })).get('/api/v1/no-existe');
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('NOT_FOUND');
    expect(typeof errorOf(res).message).toBe('string');
  });

  it('AppError → su estado y código', async () => {
    const app = appWithExtraRoutes((r) =>
      r.get('/boom', () => {
        throw new AppError(409, 'WORKLOAD_LIMIT_EXCEEDED', 'Demasiados exámenes');
      }),
    );
    const res = await request(app).get('/api/v1/boom');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: { code: 'WORKLOAD_LIMIT_EXCEEDED', message: 'Demasiados exámenes' },
    });
  });

  it('error de validación del modelo → 400 sin detalles internos', async () => {
    const app = appWithExtraRoutes((r) =>
      r.get('/modelo', () => {
        const error = new MongooseError.ValidationError();
        error.addError(
          'name',
          new MongooseError.ValidatorError({ message: 'detalle interno', path: 'name' }),
        );
        throw error;
      }),
    );
    const res = await request(app).get('/api/v1/modelo');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: { code: 'VALIDATION_ERROR', message: 'Datos no válidos' } });
  });

  it('AppError con cabeceras → las añade a la respuesta', async () => {
    const app = appWithExtraRoutes((r) =>
      r.get('/limit', () => {
        throw new AppError(429, 'TOO_MANY_ATTEMPTS', 'Espera', { 'Retry-After': '60' });
      }),
    );
    const res = await request(app).get('/api/v1/limit');
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBe('60');
  });

  it('error inesperado → 500 sin trazas ni detalles internos, y se registra', async () => {
    const error = vi.fn();
    const spyLogger = createLogger({ level: 'silent' });
    spyLogger.error = error;
    const router = express.Router();
    router.get('/boom', () => {
      throw new Error('detalle interno secreto');
    });
    const res = await request(createApp({ logger: spyLogger, extraRoutes: router })).get(
      '/api/v1/boom',
    );
    expect(res.status).toBe(500);
    expect(errorOf(res).code).toBe('INTERNAL_ERROR');
    expect(JSON.stringify(res.body)).not.toContain('secreto');
    expect(error).toHaveBeenCalled();
  });

  it('error asíncrono también llega al manejador', async () => {
    const app = appWithExtraRoutes((r) =>
      r.get('/async', async () => {
        await Promise.resolve();
        throw new AppError(404, 'COURSE_NOT_FOUND', 'Curso no encontrado');
      }),
    );
    const res = await request(app).get('/api/v1/async');
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('COURSE_NOT_FOUND');
  });

  it('JSON mal formado → 400 INVALID_JSON', async () => {
    const app = appWithExtraRoutes((r) => r.post('/eco', (_req, res) => res.json({})));
    const res = await request(app)
      .post('/api/v1/eco')
      .set('Content-Type', 'application/json')
      .send('{"a":');
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_JSON');
  });

  it('otro error 4xx del parser → su estado con BAD_REQUEST', async () => {
    const app = appWithExtraRoutes((r) => r.post('/eco', (_req, res) => res.json({})));
    const res = await request(app)
      .post('/api/v1/eco')
      .set('Content-Type', 'application/json; charset=latin-9')
      .send('{}');
    expect(res.status).toBe(415);
    expect(errorOf(res).code).toBe('BAD_REQUEST');
  });

  it('cuerpo demasiado grande → 413 PAYLOAD_TOO_LARGE', async () => {
    const app = appWithExtraRoutes((r) => r.post('/eco', (_req, res) => res.json({})));
    const res = await request(app)
      .post('/api/v1/eco')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ x: 'a'.repeat(200 * 1024) }));
    expect(res.status).toBe(413);
    expect(errorOf(res).code).toBe('PAYLOAD_TOO_LARGE');
  });
});
