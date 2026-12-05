import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseQuery } from '../../lib/validation.js';
import { workloadQuery } from './schemas.js';
import { getWorkload } from './service.js';

export function createWorkloadRouter(): Router {
  const router = express.Router();

  router.get('/courses/:id/workload', async (req, res) => {
    const actor = await getActor(req);
    const id = parseIdParam(req.params.id);
    // Profesorado del curso y su tutor; a cualquier otro, 404.
    authorize(actor, { action: 'workload:read', courseId: id.toString() });
    const { from, to } = parseQuery(workloadQuery, req.query);
    res.json(await getWorkload(id, from, to));
  });

  return router;
}
