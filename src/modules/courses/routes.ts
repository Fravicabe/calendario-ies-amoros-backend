import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import {
  assertNearbyAcademicYear,
  systemClock,
  type ClockDeps,
} from '../../lib/academic-year-guard.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { createCourseBody, delegatesBody, listCoursesQuery, updateCourseBody } from './schemas.js';
import { getAuth } from '../auth/middleware.js';
import {
  createCourse,
  listCourses,
  setDelegates,
  setDelegateSubject,
  updateCourse,
} from './service.js';

export function createCoursesRouter({ clock = systemClock }: ClockDeps = {}): Router {
  const router = express.Router();

  router.get('/courses', async (req, res) => {
    authorize(await getActor(req), { action: 'course:list' });
    res.json(await listCourses(parseQuery(listCoursesQuery, req.query)));
  });

  router.post('/courses', async (req, res) => {
    authorize(await getActor(req), { action: 'course:create' });
    const body = parseBody(createCourseBody, req.body);
    assertNearbyAcademicYear(body.academicYear, clock());
    res.status(201).json(await createCourse(body));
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

  // Permiso del delegado para publicar exámenes y entregas de una asignatura: quien la
  // imparte en el curso, o la jefatura. A cualquier otro, 404.
  for (const method of ['put', 'delete'] as const) {
    router[method]('/courses/:id/delegate-subjects/:subjectId', async (req, res) => {
      const actor = await getActor(req);
      const id = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
      const subjectId = parseIdParam(req.params.subjectId, 'SUBJECT_NOT_FOUND');
      authorize(actor, {
        action: 'delegateSubject:manage',
        courseId: id.toString(),
        subjectId: subjectId.toString(),
      });
      res.json(await setDelegateSubject(id, subjectId, method === 'put', getAuth(req).user.id));
    });
  }

  return router;
}
