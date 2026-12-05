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
