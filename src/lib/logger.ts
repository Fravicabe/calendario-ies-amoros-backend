import type { DestinationStream, Logger, LevelWithSilent } from 'pino';
import { pino } from 'pino';

/** Rutas que nunca deben aparecer en los logs (secretos y datos personales). */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-csrf-token"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.token',
  '*.email',
];

/** El token de un enlace iCal es una credencial: no puede quedar en los logs. */
const ICAL_TOKEN_IN_URL = /(\/ical\/)(?!token(?:[/?#]|$))[^/?#]+?(\.ics)?(?=[/?#]|$)/g;

/** Quita de una URL los secretos que viajan en la ruta (enlaces iCal). */
export function redactUrl(url: string): string {
  return url.replace(ICAL_TOKEN_IN_URL, '$1[REDACTADO]$2');
}

/**
 * Serializador de la petición para pino-http: la URL sin secretos y sin `params`
 * (repetirían el token). Recibe la petición ya serializada por pino.
 */
export function redactRequest(req: Record<string, unknown>): Record<string, unknown> {
  const { params: _params, ...rest } = req;
  return typeof rest.url === 'string' ? { ...rest, url: redactUrl(rest.url) } : rest;
}

export interface LoggerOptions {
  level: LevelWithSilent;
}

export function createLogger(options: LoggerOptions, destination?: DestinationStream): Logger {
  const config = {
    level: options.level,
    redact: { paths: REDACT_PATHS, censor: '[REDACTADO]' },
    base: { service: 'calendario-ies-amoros-backend' },
  };
  return destination ? pino(config, destination) : pino(config);
}
