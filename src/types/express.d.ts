import type { ActiveSession } from '../modules/auth/session.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Sesión del usuario, si la petición trae una cookie de sesión válida. */
      auth?: ActiveSession & { token: string };
    }
  }
}

export {};
