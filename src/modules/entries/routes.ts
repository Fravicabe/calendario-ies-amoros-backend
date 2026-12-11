import express, { type Router } from 'express';
import { getActor } from '../../authz/index.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import {
  calendarQuery,
  createEntryBody,
  historyQuery,
  searchQuery,
  updateEntryBody,
} from './schemas.js';
import {
  createEntry,
  deleteEntry,
  getCalendar,
  getEntryHistory,
  searchEntries,
  setDone,
  setHidden,
  updateEntry,
} from './service.js';

export interface EntriesDeps {
  /** Reloj para las fechas permitidas en notas personales (los tests lo fijan). */
  clock?: () => Date;
}

export function createEntriesRouter({ clock = () => new Date() }: EntriesDeps = {}): Router {
  const router = express.Router();

  router.get('/calendar', async (req, res) => {
    const actor = await getActor(req);
    res.json(await getCalendar(actor, parseQuery(calendarQuery, req.query)));
  });

  router.get('/calendar/search', async (req, res) => {
    const actor = await getActor(req);
    res.json(await searchEntries(actor, parseQuery(searchQuery, req.query)));
  });

  router.post('/entries', async (req, res) => {
    const actor = await getActor(req);
    res.status(201).json(await createEntry(actor, parseBody(createEntryBody, req.body), clock()));
  });

  router.patch('/entries/:id', async (req, res) => {
    const actor = await getActor(req);
    const id = parseIdParam(req.params.id);
    const input = parseBody(updateEntryBody, req.body);
    res.json(
      input.hidden === undefined
        ? await updateEntry(actor, id, input, clock())
        : await setHidden(actor, id, input.hidden),
    );
  });

  router.put('/entries/:id/done', async (req, res) => {
    const actor = await getActor(req);
    res.json(await setDone(actor, parseIdParam(req.params.id), true));
  });

  router.delete('/entries/:id/done', async (req, res) => {
    const actor = await getActor(req);
    res.json(await setDone(actor, parseIdParam(req.params.id), false));
  });

  router.delete('/entries/:id', async (req, res) => {
    const actor = await getActor(req);
    await deleteEntry(actor, parseIdParam(req.params.id));
    res.status(204).end();
  });

  router.get('/entries/:id/history', async (req, res) => {
    const actor = await getActor(req);
    const id = parseIdParam(req.params.id);
    res.json(await getEntryHistory(actor, id, parseQuery(historyQuery, req.query)));
  });

  return router;
}
