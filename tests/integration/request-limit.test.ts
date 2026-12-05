import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/create-app.js';
import type { ErrorBody } from '../../src/lib/errors.js';
import { createLogger } from '../../src/lib/logger.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { createRequestLimiter, MongoRateLimitStore } from '../../src/lib/request-limit.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

const PEPPER = 'p'.repeat(32);
const RULE = { limit: 2, windowMs: 60_000 };

function appWithLimit() {
  const router = express.Router();
  router.use(createRequestLimiter(RULE, PEPPER));
  router.get('/ping', (_req, res) => {
    res.json({ ok: true });
  });
  return createApp({ logger: createLogger({ level: 'silent' }), extraRoutes: router });
}

beforeAll(async () => {
  await startTestDb();
  await RateLimit.syncIndexes();
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('límite general de peticiones por IP', () => {
  it('deja pasar hasta el límite y luego responde 429 TOO_MANY_REQUESTS', async () => {
    const app = appWithLimit();
    const first = await request(app).get('/api/v1/ping');
    expect(first.status).toBe(200);
    expect(first.headers.ratelimit).toBeDefined();
    expect((await request(app).get('/api/v1/ping')).status).toBe(200);

    const blocked = await request(app).get('/api/v1/ping');
    expect(blocked.status).toBe(429);
    expect((blocked.body as ErrorBody).error.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('el contador se guarda en MongoDB sin la IP en claro', async () => {
    await request(appWithLimit()).get('/api/v1/ping');
    const stored = await RateLimit.find().lean();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.key).toMatch(/^req:ip:[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toMatch(/127\.0\.0\.1|::1/);
  });

  it('cada limitador cuenta aparte según su prefijo', async () => {
    const router = express.Router();
    router.use(createRequestLimiter(RULE, PEPPER));
    router.get('/alumnado', createRequestLimiter(RULE, PEPPER, 'req:students:ip:'), (_req, res) => {
      res.json({ ok: true });
    });
    const app = createApp({ logger: createLogger({ level: 'silent' }), extraRoutes: router });
    expect((await request(app).get('/api/v1/alumnado')).status).toBe(200);
    const keys = (await RateLimit.find().lean()).map((r) => r.key.split(/[0-9a-f]{64}$/)[0]);
    expect(keys.sort()).toEqual(['req:ip:', 'req:students:ip:']);
  });

  it('el almacén permite restar y reiniciar un cliente', async () => {
    const store = new MongoRateLimitStore(RULE, PEPPER);
    expect((await store.increment('203.0.113.5')).totalHits).toBe(1);
    expect((await store.increment('203.0.113.5')).totalHits).toBe(2);
    await store.decrement('203.0.113.5');
    expect((await store.increment('203.0.113.5')).totalHits).toBe(2);
    await store.resetKey('203.0.113.5');
    expect(await RateLimit.countDocuments()).toBe(0);
  });
});
