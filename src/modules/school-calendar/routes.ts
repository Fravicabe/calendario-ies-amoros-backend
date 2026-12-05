import express, { type Router } from 'express';
import { authorize, getActor } from '../../authz/index.js';
import { academicYearOf } from '../../lib/dates.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { getAuth } from '../auth/middleware.js';
import { academicYearParams, replaceSchoolCalendarBody, schoolCalendarQuery } from './schemas.js';
import {
  getSchoolCalendar,
  importOfficialCalendar,
  replaceSchoolCalendar,
  undoSchoolCalendar,
} from './service.js';

export function createSchoolCalendarRouter(): Router {
  const router = express.Router();

  router.get('/school-calendar', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:read' });
    const { academicYear } = parseQuery(schoolCalendarQuery, req.query);
    res.json(await getSchoolCalendar(academicYear ?? academicYearOf(new Date())));
  });

  router.put('/school-calendar/:academicYear', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:update' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    const body = parseBody(replaceSchoolCalendarBody, req.body);
    res.json(await replaceSchoolCalendar(academicYear, body, getAuth(req).user.id));
  });

  router.post('/school-calendar/:academicYear/import', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:update' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    res.json(await importOfficialCalendar(academicYear, getAuth(req).user.id));
  });

  router.post('/school-calendar/:academicYear/undo', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:update' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    const calendar = await undoSchoolCalendar(academicYear);
    if (calendar) res.json(calendar);
    else res.status(204).end();
  });

  return router;
}
