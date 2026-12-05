import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../../src/lib/logger.js';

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
