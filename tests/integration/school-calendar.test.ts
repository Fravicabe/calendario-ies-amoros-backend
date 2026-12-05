import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { SchoolCalendar, SchoolCalendarVersion } from '../../src/modules/school-calendar/model.js';
import { OFFICIAL_CALENDARS } from '../../src/modules/school-calendar/official/index.js';
import { getSchoolCalendar } from '../../src/modules/school-calendar/service.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados (salvo las fechas oficiales precargadas).
const { app } = buildApi();
const YEAR = '2026-2027';
const official = OFFICIAL_CALENDARS.get(YEAR);
if (!official) throw new Error('Falta el calendario oficial 2026-2027');

interface Day {
  from: string;
  to: string;
  name: { es: string; ca?: string; en?: string };
  scope: string;
  source: string;
}
interface CalendarBody {
  academicYear: string;
  startDate: string;
  endDate: string;
  nonLectiveDays: Day[];
  canUndo: boolean;
}

const ownDay = {
  from: '2027-02-15',
  name: { es: 'Día de libre disposición', ca: 'Dia de lliure disposició' },
  scope: 'local',
};
const replacement = {
  startDate: '2026-09-09',
  endDate: '2027-06-18',
  nonLectiveDays: [ownDay],
};

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    SchoolCalendar.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

const asAdmin = async () => clientFor(app, await newUser('admin'));

describe('GET /school-calendar', () => {
  it('cualquier usuario con sesión lo ve; la primera vez se crea con las fechas oficiales', async () => {
    for (const role of ['student', 'teacher', 'admin'] as const) {
      const client = await clientFor(app, await newUser(role));
      const res = await client.get(`/school-calendar?academicYear=${YEAR}`);
      expect(res.status).toBe(200);
      const body = res.body as CalendarBody;
      expect(body).toMatchObject({
        academicYear: YEAR,
        startDate: official.startDate,
        endDate: official.endDate,
        canUndo: false,
      });
      expect(body.nonLectiveDays).toHaveLength(official.nonLectiveDays.length);
      expect(body.nonLectiveDays.every((d) => d.source === 'official')).toBe(true);
    }
    expect(await SchoolCalendar.countDocuments()).toBe(1);
  });

  it('dos primeras lecturas a la vez crean un solo calendario', async () => {
    await Promise.all([getSchoolCalendar(YEAR), getSchoolCalendar(YEAR)]);
    expect(await SchoolCalendar.countDocuments()).toBe(1);
  });

  it('sin sesión → 401; curso sin datos → 404; año mal escrito → 400', async () => {
    expect((await (await clientFor(app)).get('/school-calendar')).status).toBe(401);
    const client = await clientFor(app, await newUser('student'));
    const missing = await client.get('/school-calendar?academicYear=2030-2031');
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe('SCHOOL_CALENDAR_NOT_FOUND');
    expect((await client.get('/school-calendar?academicYear=2030')).status).toBe(400);
    // Sin indicar el año, se usa el actual.
    expect([200, 404]).toContain((await client.get('/school-calendar')).status);
  });
});

describe('PUT /school-calendar/:academicYear', () => {
  it('la administración sustituye el calendario y lo puede deshacer', async () => {
    const admin = await asAdmin();
    await admin.get(`/school-calendar?academicYear=${YEAR}`);

    const res = await admin.put(`/school-calendar/${YEAR}`, replacement);
    expect(res.status).toBe(200);
    const body = res.body as CalendarBody;
    expect(body.nonLectiveDays).toEqual([{ ...ownDay, to: ownDay.from, source: 'manual' }]);
    expect(body.canUndo).toBe(true);

    const undone = await admin.post(`/school-calendar/${YEAR}/undo`);
    expect(undone.status).toBe(200);
    expect((undone.body as CalendarBody).nonLectiveDays).toHaveLength(
      official.nonLectiveDays.length,
    );
    expect((undone.body as CalendarBody).canUndo).toBe(false);

    const nothing = await admin.post(`/school-calendar/${YEAR}/undo`);
    expect(nothing.status).toBe(409);
    expect(errorOf(nothing).code).toBe('NOTHING_TO_UNDO');
  });

  it('ordena los días por fecha', async () => {
    const admin = await asAdmin();
    const res = await admin.put(`/school-calendar/${YEAR}`, {
      ...replacement,
      nonLectiveDays: [ownDay, { ...ownDay, from: '2026-11-02', to: '2026-11-03' }],
    });
    expect((res.body as CalendarBody).nonLectiveDays.map((d) => d.from)).toEqual([
      '2026-11-02',
      '2027-02-15',
    ]);
  });

  it('crear un calendario sin datos oficiales y deshacerlo lo elimina → 204', async () => {
    const admin = await asAdmin();
    const year = '2030-2031';
    const res = await admin.put(`/school-calendar/${year}`, {
      startDate: '2030-09-09',
      endDate: '2031-06-20',
      nonLectiveDays: [],
    });
    expect(res.status).toBe(200);
    expect((await admin.post(`/school-calendar/${year}/undo`)).status).toBe(204);
    expect(await SchoolCalendar.countDocuments({ academicYear: year })).toBe(0);
  });

  it('fechas fuera del año académico → 400 OUT_OF_ACADEMIC_YEAR', async () => {
    const admin = await asAdmin();
    const res = await admin.put(`/school-calendar/${YEAR}`, {
      ...replacement,
      nonLectiveDays: [{ ...ownDay, from: '2027-09-10' }],
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('OUT_OF_ACADEMIC_YEAR');
  });

  it('solo la administración lo cambia', async () => {
    for (const role of ['teacher', 'student'] as const) {
      const client = await clientFor(app, await newUser(role));
      expect((await client.put(`/school-calendar/${YEAR}`, replacement)).status).toBe(403);
      expect((await client.post(`/school-calendar/${YEAR}/import`)).status).toBe(403);
      expect((await client.post(`/school-calendar/${YEAR}/undo`)).status).toBe(403);
    }
    expect(await SchoolCalendarVersion.countDocuments()).toBe(0);
  });
});

describe('POST /school-calendar/:academicYear/import', () => {
  it('recarga las fechas oficiales sin pisar las manuales ni las fechas de inicio y fin', async () => {
    const admin = await asAdmin();
    await admin.put(`/school-calendar/${YEAR}`, {
      ...replacement,
      startDate: '2026-09-10',
      nonLectiveDays: [
        ownDay,
        // Una fecha oficial que alguien borró o cambió: la importación la restaura.
        { ...ownDay, from: '2026-10-09', name: { es: 'Cambiada' }, source: 'official' },
      ],
    });

    const res = await admin.post(`/school-calendar/${YEAR}/import`);
    expect(res.status).toBe(200);
    const body = res.body as CalendarBody;
    expect(body.startDate).toBe('2026-09-10');
    expect(body.nonLectiveDays.filter((d) => d.source === 'manual')).toHaveLength(1);
    expect(body.nonLectiveDays.filter((d) => d.source === 'official')).toHaveLength(
      official.nonLectiveDays.length,
    );
    expect(body.nonLectiveDays.some((d) => d.name.es === 'Cambiada')).toBe(false);

    // Se puede deshacer la importación.
    const undone = await admin.post(`/school-calendar/${YEAR}/undo`);
    expect((undone.body as CalendarBody).nonLectiveDays.some((d) => d.name.es === 'Cambiada')).toBe(
      true,
    );
  });

  it('sin calendario previo, lo crea con las fechas oficiales', async () => {
    const admin = await asAdmin();
    const res = await admin.post(`/school-calendar/${YEAR}/import`);
    expect(res.status).toBe(200);
    expect((res.body as CalendarBody).startDate).toBe(official.startDate);
  });

  it('curso sin datos oficiales → 404 OFFICIAL_CALENDAR_NOT_FOUND', async () => {
    const admin = await asAdmin();
    const res = await admin.post('/school-calendar/2030-2031/import');
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('OFFICIAL_CALENDAR_NOT_FOUND');
  });
});
