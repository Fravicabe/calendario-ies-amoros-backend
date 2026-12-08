import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { pageQuery } from '../../lib/pagination.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import type { InvitationDeps } from '../auth/invitation.service.js';
import { getAuth } from '../auth/middleware.js';
import { createTeacherBody } from './schemas.js';
import { resetTwoFactor } from '../auth/two-factor.service.js';
import {
  createTeacher,
  listTeachers,
  setHeadOfStudies,
  setLegacyManager,
} from './teachers.service.js';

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

  // Permiso de jefatura (P9): solo la administración. PUT lo da y DELETE lo quita.
  router.put('/teachers/:id/head-of-studies', async (req, res) => {
    authorize(await getActor(req), { action: 'headOfStudies:manage' });
    const id = parseIdParam(req.params.id);
    res.json(await setHeadOfStudies(id, true, getAuth(req).user.id));
  });

  router.delete('/teachers/:id/head-of-studies', async (req, res) => {
    authorize(await getActor(req), { action: 'headOfStudies:manage' });
    const id = parseIdParam(req.params.id);
    res.json(await setHeadOfStudies(id, false, getAuth(req).user.id));
  });

  // Responsables de Legado (spec 002): administración y jefatura.
  router.put('/teachers/:id/legacy-manager', async (req, res) => {
    authorize(await getActor(req), { action: 'legacyManager:manage' });
    const id = parseIdParam(req.params.id);
    res.json(await setLegacyManager(id, true, getAuth(req).user.id));
  });

  router.delete('/teachers/:id/legacy-manager', async (req, res) => {
    authorize(await getActor(req), { action: 'legacyManager:manage' });
    const id = parseIdParam(req.params.id);
    res.json(await setLegacyManager(id, false, getAuth(req).user.id));
  });

  // Quita la verificación en dos pasos de una cuenta del personal (profesorado o
  // administración) que ha perdido el móvil y sus códigos de recuperación.
  router.delete('/users/:id/2fa', async (req, res) => {
    authorize(await getActor(req), { action: 'account:resetTwoFactor' });
    await resetTwoFactor(parseIdParam(req.params.id));
    res.status(204).end();
  });

  return router;
}
