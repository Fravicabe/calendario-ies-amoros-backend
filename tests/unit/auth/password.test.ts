import { createHash } from 'node:crypto';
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

function suffixOf(password: string) {
  return createHash('sha1').update(password).digest('hex').toUpperCase().slice(5);
}

describe('hash de contraseñas', () => {
  it('usa Argon2id con los parámetros mínimos de OWASP', async () => {
    const hash = await hashPassword('una contraseña inventada larga');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await verifyPassword(hash, 'una contraseña inventada larga')).toBe(true);
    expect(await verifyPassword(hash, 'otra contraseña')).toBe(false);
  });

  it('un hash corrupto nunca da acceso', async () => {
    expect(await verifyPassword('no-es-un-hash', 'lo que sea')).toBe(false);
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
    await isPwnedPassword('contraseña inventada', { fetch, logger });
    const url = fetch.mock.calls[0]?.[0] as string;
    expect(url).toMatch(/\/range\/[0-9A-F]{5}$/);
    expect(url).not.toContain(suffixOf('contraseña inventada'));
  });

  it('detecta una contraseña filtrada e ignora el relleno con recuento 0', async () => {
    const pwd = 'contraseña filtrada inventada';
    const filtered = hibpReturning(`AAAAA:3\r\n${suffixOf(pwd)}:12\r\n`);
    expect(await isPwnedPassword(pwd, { fetch: filtered, logger })).toBe(true);
    const padding = hibpReturning(`${suffixOf(pwd)}:0\r\n`);
    expect(await isPwnedPassword(pwd, { fetch: padding, logger })).toBe(false);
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
    const pwd = 'contraseña filtrada inventada';
    const fetch = hibpReturning(`${suffixOf(pwd)}:5`);
    expect(await checkPasswordPolicy(pwd, { fetch, logger })).toBe('PWNED');
  });
});
