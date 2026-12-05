import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { AppError } from '../../lib/errors.js';
import { buildFeed, createIcalToken, hasIcalToken, revokeIcalToken } from './service.js';

export interface IcalDeps {
  pepper: string;
  /** Origen público de la web: el enlace pasa por el rewrite `/api/*` del frontend. */
  appOrigin: string;
  /** Reloj para la ventana del feed (los tests fijan la fecha). */
  now?: () => Date;
}

export function createIcalRouter(deps: IcalDeps): Router {
  const router = express.Router();

  router.get('/ical/token', async (req, res) => {
    const actor = await getActor(req);
    authorize(actor, { action: 'ical:manage' });
    res.json({ active: await hasIcalToken(actor.id) });
  });

  router.post('/ical/token', async (req, res) => {
    const actor = await getActor(req);
    authorize(actor, { action: 'ical:manage' });
    const token = await createIcalToken(actor.id, deps.pepper);
    res.status(201).json({ url: `${deps.appOrigin}/api/v1/ical/${token}.ics` });
  });

  router.delete('/ical/token', async (req, res) => {
    const actor = await getActor(req);
    authorize(actor, { action: 'ical:manage' });
    await revokeIcalToken(actor.id);
    res.status(204).end();
  });

  // Sin sesión: lo piden las aplicaciones de calendario. El token es la credencial.
  router.get('/ical/:token.ics', async (req, res) => {
    const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
    const feed = await buildFeed(req.params.token, deps.pepper, today);
    if (feed === null) throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
    res
      .type('text/calendar; charset=utf-8')
      .set('Content-Disposition', 'inline; filename="calendario.ics"')
      .send(feed);
  });

  return router;
}
