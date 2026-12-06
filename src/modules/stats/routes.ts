import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseQuery } from '../../lib/validation.js';
import { statsQuery } from './schemas.js';
import { getStats, type StatsDeps } from './service.js';

/** Estadísticas del centro para el panel de administración: solo cifras agregadas. */
export function createStatsRouter(deps: StatsDeps): Router {
  const router = express.Router();

  router.get('/stats', async (req, res) => {
    authorize(await getActor(req), { action: 'stats:read' });
    const { academicYear } = parseQuery(statsQuery, req.query);
    res.json(await getStats(academicYear, deps));
  });

  return router;
}
