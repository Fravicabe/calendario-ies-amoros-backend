import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { pageQuery } from '../../lib/pagination.js';
import { RATE_LIMITS } from '../../lib/rate-limit.js';
import { createRequestLimiter } from '../../lib/request-limit.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { getAuth } from '../auth/middleware.js';
import { admitStudentsBody, renameStudentBody, resendInvitationBody } from './schemas.js';
import {
  admitStudents,
  listCourseStudents,
  removeStudent,
  renameStudent,
  resendInvitation,
} from './service.js';

export function createEnrollmentsRouter(deps: InvitationDeps): Router {
  const router = express.Router();
  // Contador en MongoDB (en Vercel cada petición puede ir a una instancia distinta). Se pone
  // en cada ruta, no con `router.use`, para no limitar las rutas de otros módulos.
  const limiter = createRequestLimiter(
    RATE_LIMITS.studentManagementPerIp,
    deps.pepper,
    'req:students:ip:',
  );

  router.get('/courses/:id/students', limiter, async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:list', courseId: courseId.toString() });
    res.json(await listCourseStudents(courseId, parseQuery(pageQuery, req.query)));
  });

  router.post('/courses/:id/students', limiter, async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:admit', courseId: courseId.toString() });
    const body = parseBody(admitStudentsBody, req.body);
    res.json(await admitStudents(courseId, body, getAuth(req).user.id, deps));
  });

  router.patch('/courses/:id/students/:studentId', limiter, async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:admit', courseId: courseId.toString() });
    const { name } = parseBody(renameStudentBody, req.body);
    const studentId = parseIdParam(req.params.studentId, 'STUDENT_NOT_FOUND');
    res.json(await renameStudent(courseId, studentId, name));
  });

  router.delete('/courses/:id/students/:studentId', limiter, async (req, res) => {
    const courseId = parseIdParam(req.params.id, 'COURSE_NOT_FOUND');
    authorize(await getActor(req), { action: 'student:remove', courseId: courseId.toString() });
    await removeStudent(courseId, parseIdParam(req.params.studentId, 'STUDENT_NOT_FOUND'));
    res.status(204).end();
  });

  router.post('/invitations/:id/resend', limiter, async (req, res) => {
    const actor = await getActor(req);
    const userId = parseIdParam(req.params.id);
    const { deliver } = parseBody(resendInvitationBody, req.body);
    res.json(await resendInvitation(userId, actor, deliver, deps));
  });

  return router;
}
