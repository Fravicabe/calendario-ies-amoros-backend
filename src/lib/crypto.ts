import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** Token aleatorio de `bytes` bytes (256 bits por defecto) en base64url. */
export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

/**
 * Token de 256 bits para los que viajan dentro de un enlace (invitaciones, calendario iCal):
 * 64 caracteres hexadecimales, sin "_" ni "-". Discord, WhatsApp o un correo pueden tomar
 * "_" por cursiva o dejar fuera del enlace un "-" final, y el enlace llega roto.
 */
export function generateLinkToken(): string {
  return randomBytes(32).toString('hex');
}

/**
 * Tokens de enlace válidos: los nuevos en hexadecimal y los anteriores en base64url, que
 * siguen valiendo hasta que caduquen o se regeneren.
 */
export const LINK_TOKEN_PATTERN = /^(?:[0-9a-f]{64}|[A-Za-z0-9_-]{43})$/;

/**
 * Hash de un token para guardarlo en la base de datos. Lleva un secreto del servidor
 * (pepper): con solo una copia de la base de datos no se puede comprobar ningún token.
 */
export function hashToken(token: string, pepper: string): string {
  return createHmac('sha256', pepper).update(token).digest('hex');
}

/** Compara dos textos en tiempo constante para no filtrar información por el tiempo. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}
