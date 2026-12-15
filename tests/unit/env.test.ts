import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from '../../src/config/env.js';

const valid = {
  MONGODB_URI: 'mongodb://localhost:27017/calendario-test',
  APP_ORIGIN: 'https://calendario.example.test',
  SESSION_PEPPER: 'a'.repeat(32),
  SMTP_HOST: 'smtp.example.test',
  SMTP_USER: 'usuario-inventado@example.test',
  SMTP_PASS: 'contrasena-inventada',
  CRON_SECRET: 'b'.repeat(32),
};

describe('loadEnv', () => {
  it('acepta una configuración completa y aplica valores por defecto', () => {
    const env = loadEnv(valid);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.LOG_LEVEL).toBe('info');
    expect(env.MONGODB_URI).toBe(valid.MONGODB_URI);
  });

  it('SMTP_FROM y SMTP_PORT son opcionales; vacías cuentan como ausentes', () => {
    const env = loadEnv({ ...valid, SMTP_FROM: '', SMTP_PORT: '' });
    expect(env.SMTP_FROM).toBeUndefined();
    expect(env.SMTP_PORT).toBeUndefined();
    const brevo = loadEnv({ ...valid, SMTP_FROM: 'calendario@example.test', SMTP_PORT: '587' });
    expect(brevo.SMTP_FROM).toBe('calendario@example.test');
    expect(brevo.SMTP_PORT).toBe(587);
  });

  it('rechaza un SMTP_FROM que no es una dirección de correo', () => {
    expect(() => loadEnv({ ...valid, SMTP_FROM: 'Calendario' })).toThrow(/SMTP_FROM/);
  });

  it('convierte PORT a número', () => {
    expect(loadEnv({ ...valid, PORT: '8080' }).PORT).toBe(8080);
  });

  it('falla si falta una variable obligatoria y nombra cuál', () => {
    const incompleta: Record<string, string> = { ...valid };
    delete incompleta.SESSION_PEPPER;
    expect(() => loadEnv(incompleta)).toThrow(EnvError);
    expect(() => loadEnv(incompleta)).toThrow(/SESSION_PEPPER/);
  });

  it('rechaza secretos demasiado cortos', () => {
    expect(() => loadEnv({ ...valid, SESSION_PEPPER: 'corto' })).toThrow(/SESSION_PEPPER/);
    expect(() => loadEnv({ ...valid, CRON_SECRET: 'corto' })).toThrow(/CRON_SECRET/);
    expect(() => loadEnv({ ...valid, SETUP_SECRET: 'corto' })).toThrow(/SETUP_SECRET/);
  });

  it('SETUP_SECRET es opcional: sin él, la primera configuración está desactivada', () => {
    expect(loadEnv(valid).SETUP_SECRET).toBeUndefined();
    expect(loadEnv({ ...valid, SETUP_SECRET: 'd'.repeat(40) }).SETUP_SECRET).toBe('d'.repeat(40));
  });

  it('rechaza un MONGODB_URI que no sea de MongoDB', () => {
    expect(() => loadEnv({ ...valid, MONGODB_URI: 'http://localhost' })).toThrow(/MONGODB_URI/);
  });

  it('rechaza un APP_ORIGIN que no sea un origen limpio', () => {
    expect(() => loadEnv({ ...valid, APP_ORIGIN: 'no-es-url' })).toThrow(/APP_ORIGIN/);
    expect(() => loadEnv({ ...valid, APP_ORIGIN: 'https://x.test/ruta' })).toThrow(/APP_ORIGIN/);
  });

  it('exige HTTPS en producción', () => {
    expect(() =>
      loadEnv({ ...valid, NODE_ENV: 'production', APP_ORIGIN: 'http://x.test' }),
    ).toThrow(/APP_ORIGIN/);
    expect(loadEnv({ ...valid, NODE_ENV: 'production' }).NODE_ENV).toBe('production');
  });

  it('no filtra los valores secretos en el mensaje de error', () => {
    try {
      loadEnv({ ...valid, SESSION_PEPPER: 'secreto-corto' });
      expect.unreachable();
    } catch (e) {
      expect((e as Error).message).not.toContain('secreto-corto');
    }
  });

  it('rechaza un PORT fuera de rango', () => {
    expect(() => loadEnv({ ...valid, PORT: '70000' })).toThrow(/PORT/);
  });
});
