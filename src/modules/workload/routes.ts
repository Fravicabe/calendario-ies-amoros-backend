import express, { type Router } from 'express';
import { authorize, getActor, seesWholeCourse } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { getAuth } from '../auth/middleware.js';
import { parseQuery } from '../../lib/validation.js';
import { workloadQuery } from './schemas.js';
import { getWorkload } from './service.js';

export function createWorkloadRouter(): Router {
  const router = express.Router();

  router.get('/courses/:id/workload', async (req, res) => {
    const actor = await getActor(req);
    const id = parseIdParam(req.params.id);
    // Profesorado, tutor, jefatura y alumnado del curso; a cualquier otro, 404.
    authorize(actor, { action: 'workload:read', courseId: id.toString() });
    const { from, to } = parseQuery(workloadQuery, req.query);
    // El alumnado ve la carga de sus asignaturas y sin las notas "solo profesorado".
    const student = seesWholeCourse(actor, id.toString()) ? undefined : getAuth(req).user.id;
    res.json(await getWorkload(id, from, to, student));
  });

  return router;
}
