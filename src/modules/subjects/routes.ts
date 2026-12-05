import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { createSubjectBody, listSubjectsQuery, updateSubjectBody } from './schemas.js';
import { createSubject, listSubjects, updateSubject } from './service.js';

export function createSubjectsRouter(): Router {
  const router = express.Router();

  router.get('/subjects', async (req, res) => {
    authorize(await getActor(req), { action: 'subject:list' });
    res.json(await listSubjects(parseQuery(listSubjectsQuery, req.query)));
  });

  router.post('/subjects', async (req, res) => {
    authorize(await getActor(req), { action: 'subject:create' });
    res.status(201).json(await createSubject(parseBody(createSubjectBody, req.body)));
  });

  router.patch('/subjects/:id', async (req, res) => {
    authorize(await getActor(req), { action: 'subject:update' });
    const id = parseIdParam(req.params.id, 'SUBJECT_NOT_FOUND');
    res.json(await updateSubject(id, parseBody(updateSubjectBody, req.body)));
  });

  return router;
}
