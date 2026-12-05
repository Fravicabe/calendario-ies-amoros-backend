import mongoose from 'mongoose';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

const validEnv = {
  MONGODB_URI: 'mongodb://localhost:27017/calendario-test',
  APP_ORIGIN: 'https://calendario.example.test',
  SESSION_PEPPER: 'a'.repeat(32),
  SMTP_HOST: 'smtp.example.test',
  SMTP_USER: 'usuario-inventado@example.test',
  SMTP_PASS: 'contrasena-inventada',
  CRON_SECRET: 'b'.repeat(32),
  LOG_LEVEL: 'silent',
};

describe('punto de entrada de Vercel (src/app.ts)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
    // Al reimportar app.ts se vuelven a registrar los modelos: se borran del registro global.
    mongoose.deleteModel(/.*/);
  });

  it('exporta por defecto una app que responde', async () => {
    for (const [k, v] of Object.entries(validEnv)) vi.stubEnv(k, v);
    const { default: app } = await import('../../src/app.js');
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
  });

  it('no arranca si falta una variable de entorno', async () => {
    for (const [k, v] of Object.entries(validEnv)) vi.stubEnv(k, v);
    vi.stubEnv('SESSION_PEPPER', undefined);
    await expect(import('../../src/app.js')).rejects.toThrow(/SESSION_PEPPER/);
  });
});
