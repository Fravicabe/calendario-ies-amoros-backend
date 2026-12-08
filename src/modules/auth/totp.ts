import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Contraseña de un solo uso basada en el tiempo (TOTP, RFC 6238) con HMAC-SHA1, 6 dígitos y
 * pasos de 30 segundos: lo que entienden Google Authenticator, Aegis, Microsoft Authenticator
 * y el resto de aplicaciones. Sin dependencias: son unas pocas líneas sobre `node:crypto`.
 */
export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;
/** Pasos que se aceptan antes y después del actual, para relojes algo desajustados. */
const WINDOW_STEPS = 1;

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31] ?? '';
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31] ?? '';
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text.toUpperCase().replace(/=+$/, '')) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Base32 no válido');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Secreto nuevo de 160 bits (el tamaño recomendado para HMAC-SHA1) en base32. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

/** Código de `step` (el contador de 30 s desde 1970) para un secreto. */
export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = (digest[digest.length - 1] ?? 0) & 15;
  const binary =
    (((digest[offset] ?? 0) & 127) << 24) |
    (((digest[offset + 1] ?? 0) & 255) << 16) |
    (((digest[offset + 2] ?? 0) & 255) << 8) |
    ((digest[offset + 3] ?? 0) & 255);
  return String(binary % 10 ** TOTP_DIGITS).padStart(TOTP_DIGITS, '0');
}

export const stepAt = (now: Date) => Math.floor(now.getTime() / 1000 / TOTP_STEP_SECONDS);

/**
 * Comprueba un código y devuelve el paso al que corresponde, o `null` si no vale. Solo
 * acepta pasos posteriores a `lastStep`: un código ya usado no sirve una segunda vez, aunque
 * alguien lo haya visto por encima del hombro.
 */
export function verifyTotp(secret: string, code: string, now: Date, lastStep = -1): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const current = stepAt(now);
  let found: number | null = null;
  // Se recorren todos los pasos sin cortar al acertar, para no variar el tiempo de respuesta.
  for (let step = current - WINDOW_STEPS; step <= current + WINDOW_STEPS; step++) {
    if (step > lastStep && totpCode(secret, step) === code && found === null) found = step;
  }
  return found;
}

/** Enlace que leen las aplicaciones de autenticación (también en código QR). */
export function otpauthUri(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`;
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(TOTP_DIGITS),
    period: String(TOTP_STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Clave de cifrado del secreto: se deriva del pepper, así no hay otra variable que gestionar. */
function secretKey(pepper: string): Buffer {
  return Buffer.from(hkdfSync('sha256', pepper, '', 'totp-secret-v1', 32));
}

/**
 * Cifra el secreto antes de guardarlo (AES-256-GCM): con solo una copia de la base de datos
 * no se pueden generar códigos. Formato `v1.<iv>.<etiqueta>.<texto>` en base64url.
 */
export function encryptSecret(secret: string, pepper: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', secretKey(pepper), iv);
  const text = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), text]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

export function decryptSecret(stored: string, pepper: string): string {
  const [version, iv, tag, text] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !text) throw new Error('Secreto con formato desconocido');
  const decipher = createDecipheriv('aes-256-gcm', secretKey(pepper), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(text, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

/** Códigos de recuperación: `xxxxx-xxxxx` en hexadecimal, 40 bits de azar cada uno. */
export const RECOVERY_CODE_COUNT = 8;
export const RECOVERY_CODE_PATTERN = /^[0-9a-f]{5}-[0-9a-f]{5}$/;
export function generateRecoveryCodes(): string[] {
  return Array.from({ length: RECOVERY_CODE_COUNT }, () => {
    const hex = randomBytes(5).toString('hex');
    return `${hex.slice(0, 5)}-${hex.slice(5)}`;
  });
}
