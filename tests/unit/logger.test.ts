import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger, redactRequest, redactUrl } from '../../src/lib/logger.js';

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      lines.push(chunk.toString());
      cb();
    },
  });
  return { lines, stream };
}

describe('createLogger', () => {
  it('redacta cookies, cabeceras de autenticación, contraseñas, tokens y correos', () => {
    const { lines, stream } = capture();
    const logger = createLogger({ level: 'info' }, stream);
    logger.info({
      req: {
        headers: {
          cookie: '__Host-sid=valor-secreto',
          authorization: 'Bearer valor-secreto',
          'x-csrf-token': 'valor-secreto',
        },
      },
      res: { headers: { 'set-cookie': '__Host-sid=valor-secreto' } },
      body: { password: 'valor-secreto', token: 'valor-secreto', email: 'alumno@example.test' },
    });
    const out = lines.join('');
    expect(out).not.toContain('valor-secreto');
    expect(out).not.toContain('alumno@example.test');
    expect(out).toContain('[REDACTADO]');
  });
});

describe('redactUrl y redactRequest', () => {
  const token = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCd';

  it('quita el token de los enlaces iCal, con o sin .ics y con query', () => {
    expect(redactUrl(`/api/v1/ical/${token}.ics`)).toBe('/api/v1/ical/[REDACTADO].ics');
    expect(redactUrl(`/api/v1/ical/${token}`)).toBe('/api/v1/ical/[REDACTADO]');
    expect(redactUrl(`/api/v1/ical/${token}.ics?x=1`)).toBe('/api/v1/ical/[REDACTADO].ics?x=1');
  });

  it('deja intactas la gestión del enlace y el resto de rutas', () => {
    expect(redactUrl('/api/v1/ical/token')).toBe('/api/v1/ical/token');
    expect(redactUrl('/api/v1/ical/token?x=1')).toBe('/api/v1/ical/token?x=1');
    expect(redactUrl('/api/v1/calendar?from=2026-11-01')).toBe('/api/v1/calendar?from=2026-11-01');
  });

  it('la petición serializada pierde el token y los params', () => {
    const out = redactRequest({
      method: 'GET',
      url: `/api/v1/ical/${token}.ics`,
      params: { token },
    });
    expect(JSON.stringify(out)).not.toContain(token);
    expect(out).toEqual({ method: 'GET', url: '/api/v1/ical/[REDACTADO].ics' });
    expect(redactRequest({ method: 'GET' })).toEqual({ method: 'GET' });
  });
});
