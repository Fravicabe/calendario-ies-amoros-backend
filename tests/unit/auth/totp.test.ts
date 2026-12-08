import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  generateTotpSecret,
  otpauthUri,
  RECOVERY_CODE_PATTERN,
  stepAt,
  totpCode,
  verifyTotp,
} from '../../../src/modules/auth/totp.js';

// Vector de pruebas del RFC 6238 (SHA-1, secreto "12345678901234567890"), con 6 dígitos.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));
const PEPPER = 'p'.repeat(32);

describe('base32', () => {
  it('ida y vuelta, y rechaza caracteres que no son base32', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
    expect(() => base32Decode('1')).toThrow();
  });
});

describe('TOTP (RFC 6238)', () => {
  it.each([
    [59, '287082'],
    [1_111_111_109, '081804'],
    [1_111_111_111, '050471'],
    [1_234_567_890, '005924'],
    [2_000_000_000, '279037'],
  ])('en el segundo %i el código es %s', (seconds, code) => {
    expect(totpCode(RFC_SECRET, stepAt(new Date(seconds * 1000)))).toBe(code);
  });

  it('acepta el paso actual y los vecinos, y no los lejanos', () => {
    const now = new Date(1_234_567_890_000);
    const step = stepAt(now);
    for (const s of [step - 1, step, step + 1]) {
      expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, s), now)).toBe(s);
    }
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step + 3), now)).toBeNull();
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step - 3), now)).toBeNull();
  });

  it('un código ya usado no sirve otra vez', () => {
    const now = new Date(1_234_567_890_000);
    const step = stepAt(now);
    const code = totpCode(RFC_SECRET, step);
    expect(verifyTotp(RFC_SECRET, code, now, step)).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, now, step - 1)).toBe(step);
  });

  it('rechaza lo que no son seis dígitos', () => {
    const now = new Date(1_234_567_890_000);
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 456', "' || 1"]) {
      expect(verifyTotp(RFC_SECRET, bad, now)).toBeNull();
    }
  });
});

describe('secreto y enlace', () => {
  it('genera secretos distintos de 160 bits', () => {
    const a = generateTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(generateTotpSecret()).not.toBe(a);
  });

  it('cifra y descifra, y falla con otro pepper o con datos tocados', () => {
    const stored = encryptSecret(RFC_SECRET, PEPPER);
    expect(stored).not.toContain(RFC_SECRET);
    expect(encryptSecret(RFC_SECRET, PEPPER)).not.toBe(stored);
    expect(decryptSecret(stored, PEPPER)).toBe(RFC_SECRET);
    expect(() => decryptSecret(stored, 'q'.repeat(32))).toThrow();
    expect(() => decryptSecret(`${stored.slice(0, -2)}AA`, PEPPER)).toThrow();
    expect(() => decryptSecret('v0.a.b.c', PEPPER)).toThrow();
  });

  it('el enlace otpauth lleva el secreto, el emisor y la cuenta', () => {
    const uri = otpauthUri(RFC_SECRET, 'jefatura@edu.gva.es', 'Calendario IES Amorós');
    expect(
      uri.startsWith('otpauth://totp/Calendario%20IES%20Amor%C3%B3s:jefatura%40edu.gva.es?'),
    ).toBe(true);
    const params = new URL(uri).searchParams;
    expect(params.get('secret')).toBe(RFC_SECRET);
    expect(params.get('issuer')).toBe('Calendario IES Amorós');
    expect(params.get('digits')).toBe('6');
    expect(params.get('period')).toBe('30');
  });
});

describe('códigos de recuperación', () => {
  it('son 8, con el formato esperado y distintos', () => {
    const codes = generateRecoveryCodes();
    expect(codes).toHaveLength(8);
    expect(new Set(codes).size).toBe(8);
    for (const code of codes) expect(code).toMatch(RECOVERY_CODE_PATTERN);
  });
});
