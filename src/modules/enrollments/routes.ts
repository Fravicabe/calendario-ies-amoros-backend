import express, { type Router } from 'express';
import rateLimit from 'express-rate-limit';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { pageQuery } from '../../lib/pagination.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { getAuth } from '../auth/middleware.js';
import { admitStudentsBody, resendInvitationBody } from './schemas.js';
import { admitStudents, listCourseStudents, removeStudent, resendInvitation } from './service.js';

export function createEnrollmentsRouter(deps: InvitationDeps): Router {
  const router = express.Router();
  const enrollmentsRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 100,
  });

  router.use(enrollmentsRateLimiter);

  router.get('/courses/:id/students', async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:list', courseId: courseId.toString() });
    res.json(await listCourseStudents(courseId, parseQuery(pageQuery, req.query)));
  });

  router.post('/courses/:id/students', async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:admit', courseId: courseId.toString() });
    const body = parseBody(admitStudentsBody, req.body);
    res.json(await admitStudents(courseId, body, getAuth(req).user.id, deps));
  });

  router.delete('/courses/:id/students/:studentId', async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:remove', courseId: courseId.toString() });
    await removeStudent(courseId, parseIdParam(req.params.studentId, 'STUDENT_NOT_FOUND'));
    res.status(204).end();
  });

  router.post('/invitations/:id/resend', async (req, res) => {
    const actor = await getActor(req);
    const userId = parseIdParam(req.params.id);
    const { deliver } = parseBody(resendInvitationBody, req.body);
    res.json(await resendInvitation(userId, actor, deliver, deps));
  });

  return router;
}
