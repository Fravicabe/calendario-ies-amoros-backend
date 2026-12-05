import type { Request, RequestHandler, Response } from 'express';
import { safeEqual } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { resolveSession, type SessionDeps } from './session.service.js';

/**
 * `__Host-` obliga al navegador a exigir Secure, Path=/ y ningún Domain: la cookie no se
 * puede fijar desde un subdominio ni viajar por HTTP.
 */
export const SESSION_COOKIE = '__Host-sid';
export const CSRF_HEADER = 'x-csrf-token';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Lee una cookie concreta sin dependencias externas. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) {
      return part.slice(index + 1).trim();
    }
  }
  return undefined;
}

export function setSessionCookie(res: Response, token: string, expiresAt: Date): void {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
}

/** Si la petición trae una cookie de sesión válida, deja la sesión en `req.auth`. */
export function loadSession(deps: SessionDeps): RequestHandler {
  return async (req, res, next) => {
    const token = readCookie(req.headers.cookie, SESSION_COOKIE);
    if (token) {
      const session = await resolveSession(token, deps);
      if (session) req.auth = { ...session, token };
      else clearSessionCookie(res);
    }
    next();
  };
}

/** Devuelve la sesión de la petición o responde 401 si no hay. */
export function getAuth(req: Request): NonNullable<Request['auth']> {
  if (!req.auth) throw new AppError(401, 'UNAUTHENTICATED', 'Inicia sesión para continuar');
  return req.auth;
}

export const requireAuth: RequestHandler = (req, _res, next) => {
  getAuth(req);
  next();
};

/**
 * Protección CSRF para peticiones que modifican datos:
 * 1. El origen (cabecera `Origin`, o `Referer` si falta) debe ser el del frontend.
 * 2. Con sesión, la cabecera `X-CSRF-Token` debe coincidir con el token de la sesión.
 */
export function csrfProtection(appOrigin: string): RequestHandler {
  return (req, _res, next) => {
    if (!UNSAFE_METHODS.has(req.method)) {
      next();
      return;
    }
    if (requestOrigin(req.headers.origin, req.headers.referer) !== appOrigin) {
      throw new AppError(403, 'CSRF_ORIGIN', 'Origen de la petición no permitido');
    }
    if (req.auth) {
      const header = req.headers[CSRF_HEADER];
      if (typeof header !== 'string' || !safeEqual(header, req.auth.csrfToken)) {
        throw new AppError(403, 'CSRF_TOKEN', 'Falta el token CSRF o no es válido');
      }
    }
    next();
  };
}

function requestOrigin(origin: string | undefined, referer: string | undefined): string | null {
  if (origin) return origin;
  if (referer && URL.canParse(referer)) return new URL(referer).origin;
  return null;
}
