import type { Actor } from '../authz/actor.js';
import type { ActiveSession } from '../modules/auth/session.service.js';

declare global {
  namespace Express {
    interface Request {
      /** Sesión del usuario, si la petición trae una cookie de sesión válida. */
      auth?: ActiveSession & { token: string };
      /** Papeles del usuario en cada curso, calculados una vez por petición (`getActor`). */
      actor?: Actor;
    }
  }
}

export {};
