import {
  assertNearbyAcademicYear,
  systemClock,
  type ClockDeps,
} from '../../lib/academic-year-guard.js';
import express, { type Router } from 'express';
import { authorize, can, getActor } from '../../authz/index.js';
import { academicYearOf } from '../../lib/dates.js';
import { parseIdParam } from '../../lib/ids.js';
import { parseBody, parseQuery } from '../../lib/validation.js';
import { getAuth } from '../auth/middleware.js';
import {
  academicYearParams,
  addNonLectiveDayBody,
  replaceSchoolCalendarBody,
  schoolCalendarQuery,
} from './schemas.js';
import {
  addNonLectiveDay,
  getSchoolCalendar,
  importOfficialCalendar,
  removeNonLectiveDay,
  replaceSchoolCalendar,
  undoSchoolCalendar,
} from './service.js';

export function createSchoolCalendarRouter({ clock = systemClock }: ClockDeps = {}): Router {
  const router = express.Router();

  router.get('/school-calendar', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:read' });
    const { academicYear } = parseQuery(schoolCalendarQuery, req.query);
    res.json(await getSchoolCalendar(academicYear ?? academicYearOf(new Date())));
  });

  router.put('/school-calendar/:academicYear', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:update' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    assertNearbyAcademicYear(academicYear, clock());
    const body = parseBody(replaceSchoolCalendarBody, req.body);
    res.json(await replaceSchoolCalendar(academicYear, body, getAuth(req).user.id));
  });

  router.post('/school-calendar/:academicYear/import', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:update' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    assertNearbyAcademicYear(academicYear, clock());
    res.json(await importOfficialCalendar(academicYear, getAuth(req).user.id));
  });

  router.post('/school-calendar/:academicYear/days', async (req, res) => {
    authorize(await getActor(req), { action: 'schoolCalendar:editDays' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    const body = parseBody(addNonLectiveDayBody, req.body);
    res.status(201).json(await addNonLectiveDay(academicYear, body, getAuth(req).user.id));
  });

  router.delete('/school-calendar/:academicYear/days/:dayId', async (req, res) => {
    const actor = await getActor(req);
    authorize(actor, { action: 'schoolCalendar:editDays' });
    const { academicYear } = parseBody(academicYearParams, req.params);
    const dayId = parseIdParam(req.params.dayId, 'DAY_NOT_FOUND');
    res.json(
      await removeNonLectiveDay(academicYear, dayId, {
        id: getAuth(req).user.id,
        canRemoveOfficial: can(actor, { action: 'schoolCalendar:update' }),
      }),
    );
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
