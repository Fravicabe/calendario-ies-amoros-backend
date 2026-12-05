import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { pageQuery } from '../../lib/pagination.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { getAuth } from '../auth/middleware.js';
import { createTeacherBody } from './schemas.js';
import { createTeacher, listTeachers } from './teachers.service.js';

export function createTeachersRouter(deps: InvitationDeps): Router {
  const router = express.Router();

  router.get('/teachers', async (req, res) => {
    authorize(await getActor(req), { action: 'teacher:list' });
    res.json(await listTeachers(parseQuery(pageQuery, req.query)));
  });

  router.post('/teachers', async (req, res) => {
    authorize(await getActor(req), { action: 'teacher:create' });
    const body = parseBody(createTeacherBody, req.body);
    res.status(201).json(await createTeacher(body, getAuth(req).user.id, deps));
  });

  return router;
}
