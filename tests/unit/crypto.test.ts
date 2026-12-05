import { describe, expect, it } from 'vitest';
import { generateToken, hashToken, safeEqual } from '../../src/lib/crypto.js';

describe('crypto', () => {
  it('genera tokens de 256 bits distintos y seguros para URL', () => {
    const a = generateToken();
    const b = generateToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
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
