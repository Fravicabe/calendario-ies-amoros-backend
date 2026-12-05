import express, { type Router } from 'express';
import { RATE_LIMITS } from './lib/rate-limit.js';
import { createRequestLimiter } from './lib/request-limit.js';
import type { AccountDeps } from './modules/auth/account.service.js';
import { csrfProtection, loadSession } from './modules/auth/middleware.js';
import { createAuthRouter } from './modules/auth/routes.js';

export interface ApiDeps extends AccountDeps {
  /** Origen del frontend, para la protección CSRF. */
  appOrigin: string;
  /** Conecta con MongoDB (la conexión se reutiliza entre peticiones). */
  connect: () => Promise<unknown>;
}

/** Todas las rutas de la API salvo `/health`, que no necesita base de datos. */
export function createApiRouter(deps: ApiDeps): Router {
  const router = express.Router();
  router.use(async (_req, _res, next) => {
    await deps.connect();
    next();
  });
  router.use(createRequestLimiter(RATE_LIMITS.apiRequestsPerIp, deps.pepper));
  router.use(loadSession(deps));
  router.use(csrfProtection(deps.appOrigin));
  router.use(createAuthRouter(deps));
  return router;
}
