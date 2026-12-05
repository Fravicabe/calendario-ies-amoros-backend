import express, { type Router } from 'express';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { requireCronSecret } from './auth.js';
import { retryFailedInvitations } from './invitations.js';

export interface CronDeps extends InvitationDeps {
  /** Secreto con el que Vercel Cron firma sus llamadas. */
  cronSecret: string;
}

/** Tareas programadas (vercel.json). Solo las puede lanzar quien tenga `CRON_SECRET`. */
export function createCronRouter(deps: CronDeps): Router {
  const router = express.Router();
  router.use('/cron', requireCronSecret(deps.cronSecret));

  router.get('/cron/invitations', async (_req, res) => {
    res.json(await retryFailedInvitations(deps));
  });

  return router;
}
