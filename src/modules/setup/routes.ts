import { createHash, timingSafeEqual } from 'node:crypto';
import express, { type Router } from 'express';
import { hashToken } from '../../lib/crypto.js';
import { AppError, tooManyRequests } from '../../lib/errors.js';
import { attemptLimit, RATE_LIMITS } from '../../lib/rate-limit.js';
import { clientIp, parseBody } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { createFirstAdminBody } from './schemas.js';
import { createFirstAdmin, needsFirstAdmin } from './service.js';

export interface SetupDeps extends InvitationDeps {
  /** `SETUP_SECRET`. Sin él, la primera configuración está desactivada. */
  setupSecret?: string | undefined;
}

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * Primera configuración: crea la cuenta de administración inicial en una base de datos
 * vacía. Exige el secreto `SETUP_SECRET` (comparado en tiempo constante), tiene un límite
 * de intentos por IP y se desactiva sola en cuanto hay una cuenta de administración activa.
 */
export function createSetupRouter(deps: SetupDeps): Router {
  const router = express.Router();
  const expected = deps.setupSecret ? digest(deps.setupSecret) : null;

  router.get('/setup', async (_req, res) => {
    res.json({ available: expected !== null && (await needsFirstAdmin()) });
  });

  router.post('/setup/admin', async (req, res) => {
    if (!expected) {
      throw new AppError(404, 'SETUP_DISABLED', 'La primera configuración no está activada');
    }
    const limit = await attemptLimit(
      `setup:ip:${hashToken(clientIp(req), deps.pepper)}`,
      RATE_LIMITS.setupPerIp,
      (deps.now ?? (() => new Date()))(),
    );
    if (limit.limited) {
      throw tooManyRequests(
        'TOO_MANY_ATTEMPTS',
        'Demasiados intentos. Espera y vuelve a probar',
        limit.retryAfterSeconds,
      );
    }
    const body = parseBody(createFirstAdminBody, req.body);
    if (!timingSafeEqual(digest(body.secret), expected)) {
      throw new AppError(401, 'INVALID_SETUP_SECRET', 'La clave de configuración no es correcta');
    }
    const { secret: _secret, ...admin } = body;
    const result = await createFirstAdmin(admin, deps);
    res.status(201).json({ link: result.link, expiresAt: result.expiresAt.toISOString() });
  });

  return router;
}
