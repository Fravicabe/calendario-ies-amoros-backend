import { describe, expect, it, vi } from 'vitest';
import {
  checkPasswordPolicy,
  getDummyHash,
  hashPassword,
  isPwnedPassword,
  verifyPassword,
} from '../../../src/modules/auth/password.js';

const logger = { warn: vi.fn() };

function hibpReturning(body: string, status = 200) {
  return vi.fn<typeof fetch>(() => Promise.resolve(new Response(body, { status })));
}

// Vectores SHA-1 precalculados (sha1sum) de contraseñas inventadas: el test no reimplementa
// el cálculo que comprueba. SHA-1 lo exige la API de HIBP; no se usa para guardar contraseñas.
const INVENTADA = {
  pwd: 'contraseña inventada',
  prefix: '80A29',
  suffix: '5C90484B02D232D0A42E323EBA85D425992',
};
const FILTRADA = {
  pwd: 'contraseña filtrada inventada',
  suffix: '7007634673A1EFA39E912C8BAE68B7D1B37',
};

describe('hash de contraseñas', () => {
  it('usa Argon2id con los parámetros mínimos de OWASP', async () => {
    const hash = await hashPassword('una contraseña inventada larga');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, 'una contraseña inventada larga')).toBe(true);
    expect(await verifyPassword(hash, 'otra contraseña')).toBe(false);
  });

  it('un hash corrupto nunca da acceso', async () => {
    expect(await verifyPassword('no-es-un-hash', 'lo que sea')).toBe(false);
    expect(await verifyPassword(null, 'lo que sea')).toBe(false);
    expect(await verifyPassword(undefined, '')).toBe(false);
  });

  it('el hash ficticio es un Argon2id válido y se reutiliza', async () => {
    const dummy = await getDummyHash();
    expect(dummy).toMatch(/^\$argon2id\$/);
    expect(await getDummyHash()).toBe(dummy);
  });
});

describe('Have I Been Pwned (k-anonimato)', () => {
  it('solo envía los 5 primeros caracteres del SHA-1', async () => {
    const fetch = hibpReturning('');
    await isPwnedPassword(INVENTADA.pwd, { fetch, logger });
    const url = fetch.mock.calls[0]?.[0] as string;
    expect(url).toBe(`https://api.pwnedpasswords.com/range/${INVENTADA.prefix}`);
    expect(url).not.toContain(INVENTADA.suffix);
  });

  it('detecta una contraseña filtrada e ignora el relleno con recuento 0', async () => {
    const filtered = hibpReturning(`AAAAA:3\r\n${FILTRADA.suffix}:12\r\n`);
    expect(await isPwnedPassword(FILTRADA.pwd, { fetch: filtered, logger })).toBe(true);
    const padding = hibpReturning(`${FILTRADA.suffix}:0\r\n`);
    expect(await isPwnedPassword(FILTRADA.pwd, { fetch: padding, logger })).toBe(false);
  });

  it('si el servicio falla, deja pasar y registra un aviso', async () => {
    const warn = vi.fn();
    const down = hibpReturning('error', 503);
    expect(await isPwnedPassword('x', { fetch: down, logger: { warn }, timeoutMs: 50 })).toBe(
      false,
    );
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('política de contraseñas', () => {
  const deps = { fetch: hibpReturning(''), logger };

  it('exige al menos 12 caracteres y como mucho 128', async () => {
    expect(await checkPasswordPolicy('corta', deps)).toBe('TOO_SHORT');
    expect(await checkPasswordPolicy('a'.repeat(129), deps)).toBe('TOO_LONG');
    expect(await checkPasswordPolicy('una frase larga inventada', deps)).toBeNull();
  });

  it('rechaza contraseñas filtradas', async () => {
    const fetch = hibpReturning(`${FILTRADA.suffix}:5`);
    expect(await checkPasswordPolicy(FILTRADA.pwd, { fetch, logger })).toBe('PWNED');
  });
});
