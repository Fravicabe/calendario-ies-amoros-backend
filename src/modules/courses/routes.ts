import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { createCourseBody, delegatesBody, listCoursesQuery, updateCourseBody } from './schemas.js';
import { createCourse, listCourses, setDelegates, updateCourse } from './service.js';

export function createCoursesRouter(): Router {
  const router = express.Router();

  router.get('/courses', async (req, res) => {
    authorize(await getActor(req), { action: 'course:list' });
    res.json(await listCourses(parseQuery(listCoursesQuery, req.query)));
  });

  router.post('/courses', async (req, res) => {
    authorize(await getActor(req), { action: 'course:create' });
    res.status(201).json(await createCourse(parseBody(createCourseBody, req.body)));
  });

  router.patch('/courses/:id', async (req, res) => {
    authorize(await getActor(req), { action: 'course:update' });
    const id = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    res.json(await updateCourse(id, parseBody(updateCourseBody, req.body)));
  });

  router.put('/courses/:id/delegates', async (req, res) => {
    const actor = await getActor(req);
    const id = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    // Solo el tutor del curso; a cualquier otro le responde 404, como si no existiera.
    authorize(actor, { action: 'course:setDelegates', courseId: id.toString() });
    res.json(await setDelegates(id, parseBody(delegatesBody, req.body)));
  });

  return router;
}
