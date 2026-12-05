/**
 * Error de dominio con un código estable que el frontend traduce.
 * El mensaje es para personas y nunca debe contener datos internos.
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    /** Cabeceras extra de la respuesta, por ejemplo `Retry-After`. */
    public readonly headers: Readonly<Record<string, string>> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export interface ErrorBody {
  error: { code: string; message: string };
}

export function errorBody(code: string, message: string): ErrorBody {
  return { error: { code, message } };
}

/** 429 con `Retry-After` (segundos), para cualquier límite de intentos. */
export function tooManyRequests(
  code: string,
  message: string,
  retryAfterSeconds: number,
): AppError {
  return new AppError(429, code, message, { 'Retry-After': String(retryAfterSeconds) });
}
