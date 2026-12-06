import { describe, expect, it } from 'vitest';
import {
  generateLinkToken,
  generateToken,
  hashToken,
  LINK_TOKEN_PATTERN,
  safeEqual,
} from '../../src/lib/crypto.js';

describe('crypto', () => {
  it('genera tokens de 256 bits distintos y seguros para URL', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('los tokens de enlace solo llevan 0-9 y a-f, para que ninguna app los tome por formato', () => {
    const a = generateLinkToken();
    expect(a).not.toBe(generateLinkToken());
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(LINK_TOKEN_PATTERN.test(a)).toBe(true);
    // Los enlaces anteriores (base64url) siguen siendo válidos hasta caducar.
    expect(LINK_TOKEN_PATTERN.test(generateToken())).toBe(true);
    expect(LINK_TOKEN_PATTERN.test('A'.repeat(64))).toBe(false);
    expect(LINK_TOKEN_PATTERN.test('a'.repeat(63))).toBe(false);
  });

  it('el hash del token depende del pepper y no contiene el token', () => {
    const token = generateToken();
    const h1 = hashToken(token, 'p'.repeat(32));
    expect(h1).toBe(hashToken(token, 'p'.repeat(32)));
    expect(h1).not.toBe(hashToken(token, 'q'.repeat(32)));
    expect(h1).not.toContain(token);
  });

  it('compara textos de cualquier longitud', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
