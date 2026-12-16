import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import {
  assertNearbyAcademicYear,
  systemClock,
  type ClockDeps,
} from '../../lib/academic-year-guard.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { createSubjectBody, listSubjectsQuery, updateSubjectBody } from './schemas.js';
import { createSubject, listStudentSubjects, listSubjects, updateSubject } from './service.js';

export function createSubjectsRouter({ clock = systemClock }: ClockDeps = {}): Router {
  const router = express.Router();

  router.get('/subjects', async (req, res) => {
    const actor = await getActor(req);
    const query = parseQuery(listSubjectsQuery, req.query);
    if (actor.role === 'student' && query.courseId !== undefined) {
      // El alumnado solo ve las asignaturas de sus cursos (para filtrar su calendario) y sin
      // saber quién las imparte.
      authorize(actor, { action: 'calendar:read', courseId: query.courseId });
      res.json(await listStudentSubjects(actor.id, query.courseId));
      return;
    }
    authorize(actor, { action: 'subject:list' });
    res.json(await listSubjects(query));
  });

  router.post('/subjects', async (req, res) => {
    authorize(await getActor(req), { action: 'subject:create' });
    const body = parseBody(createSubjectBody, req.body);
    assertNearbyAcademicYear(body.academicYear, clock());
    res.status(201).json(await createSubject(body));
  });

  router.patch('/subjects/:id', async (req, res) => {
    authorize(await getActor(req), { action: 'subject:update' });
    const id = parseIdParam(req.params.id, 'SUBJECT_NOT_FOUND');
    res.json(await updateSubject(id, parseBody(updateSubjectBody, req.body)));
  });

  return router;
}
