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
  id: string;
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
    expect(body.nonLectiveDays).toEqual([
      { ...ownDay, id: expect.any(String) as string, to: ownDay.from, source: 'manual' },
    ]);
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
    const year = '2027-2028';
    const res = await admin.put(`/school-calendar/${year}`, {
      startDate: '2027-09-09',
      endDate: '2028-06-20',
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
    const res = await admin.post('/school-calendar/2027-2028/import');
    expect(res.status).toBe(404);
    expect(errorOf(res).code).toBe('OFFICIAL_CALENDAR_NOT_FOUND');
  });

  it('un curso académico lejano (p. ej. 3026-3027) → 400 OUT_OF_RANGE', async () => {
    const admin = await asAdmin();
    for (const year of ['2024-2025', '2030-2031', '3026-3027']) {
      const imported = await admin.post(`/school-calendar/${year}/import`);
      expect([imported.status, errorOf(imported).code], year).toEqual([400, 'OUT_OF_RANGE']);
    }
    const put = await admin.put('/school-calendar/3026-3027', {
      startDate: '3026-09-09',
      endDate: '3027-06-20',
      nonLectiveDays: [],
    });
    expect(errorOf(put).code).toBe('OUT_OF_RANGE');
  });
});

describe('días sueltos: /school-calendar/:academicYear/days', () => {
  const extraDay = {
    from: '2027-02-15',
    to: '2027-02-16',
    name: { es: 'Días de libre disposición' },
    scope: 'school',
  };
  const officialDay = (body: CalendarBody) => {
    const day = body.nonLectiveDays.find((d) => d.source === 'official');
    if (!day) throw new Error('Falta un día oficial');
    return day;
  };

  it('el profesorado añade un día manual y lo puede quitar; queda en el historial', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    const added = await teacher.post(`/school-calendar/${YEAR}/days`, extraDay);
    expect(added.status).toBe(201);
    const body = added.body as CalendarBody;
    const day = body.nonLectiveDays.find((d) => d.from === extraDay.from);
    expect(day).toMatchObject({ ...extraDay, source: 'manual', id: expect.any(String) as string });
    expect(body.nonLectiveDays).toHaveLength(official.nonLectiveDays.length + 1);
    // Ordenados por fecha.
    const froms = body.nonLectiveDays.map((d) => d.from);
    expect(froms).toEqual([...froms].sort());
    expect(body.canUndo).toBe(true);

    const removed = await teacher.delete(`/school-calendar/${YEAR}/days/${day?.id ?? ''}`);
    expect(removed.status).toBe(200);
    expect((removed.body as CalendarBody).nonLectiveDays).toHaveLength(
      official.nonLectiveDays.length,
    );
    expect(await SchoolCalendarVersion.countDocuments({ academicYear: YEAR })).toBe(2);

    // La administración puede deshacer el borrado y el día vuelve con el mismo id.
    const undone = await (await asAdmin()).post(`/school-calendar/${YEAR}/undo`);
    expect((undone.body as CalendarBody).nonLectiveDays.map((d) => d.id)).toContain(day?.id);
  });

  it('un solo día: `to` es igual que `from`', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    const res = await teacher.post(`/school-calendar/${YEAR}/days`, {
      ...extraDay,
      to: undefined,
    });
    expect(res.status).toBe(201);
    expect((res.body as CalendarBody).nonLectiveDays).toContainEqual(
      expect.objectContaining({ from: extraDay.from, to: extraDay.from }),
    );
  });

  it('dos días añadidos a la vez se guardan los dos', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    await teacher.get(`/school-calendar?academicYear=${YEAR}`);
    await Promise.all([
      teacher.post(`/school-calendar/${YEAR}/days`, extraDay),
      teacher.post(`/school-calendar/${YEAR}/days`, {
        ...extraDay,
        from: '2027-05-03',
        to: undefined,
      }),
    ]);
    const calendar = await SchoolCalendar.findOne({ academicYear: YEAR }).lean();
    expect(calendar?.nonLectiveDays).toHaveLength(official.nonLectiveDays.length + 2);
  });

  it('un día oficial solo lo quita la administración → 403 OFFICIAL_DAY', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    const calendar = (await teacher.get(`/school-calendar?academicYear=${YEAR}`))
      .body as CalendarBody;
    const day = officialDay(calendar);

    const denied = await teacher.delete(`/school-calendar/${YEAR}/days/${day.id}`);
    expect(denied.status).toBe(403);
    expect(errorOf(denied).code).toBe('OFFICIAL_DAY');

    const admin = await asAdmin();
    const removed = await admin.delete(`/school-calendar/${YEAR}/days/${day.id}`);
    expect(removed.status).toBe(200);
    expect((removed.body as CalendarBody).nonLectiveDays.map((d) => d.id)).not.toContain(day.id);
  });

  it('el alumnado no añade ni quita días → 403', async () => {
    const admin = await asAdmin();
    const calendar = (await admin.get(`/school-calendar?academicYear=${YEAR}`))
      .body as CalendarBody;
    const student = await clientFor(app, await newUser('student'));
    expect((await student.post(`/school-calendar/${YEAR}/days`, extraDay)).status).toBe(403);
    expect(
      (await student.delete(`/school-calendar/${YEAR}/days/${officialDay(calendar).id}`)).status,
    ).toBe(403);
    expect(await SchoolCalendarVersion.countDocuments()).toBe(0);
  });

  it('día inexistente o id mal escrito → 404 DAY_NOT_FOUND', async () => {
    const admin = await asAdmin();
    await admin.get(`/school-calendar?academicYear=${YEAR}`);
    for (const id of ['665f1c2a9b1e8a0012345678', 'no-es-un-id']) {
      const res = await admin.delete(`/school-calendar/${YEAR}/days/${id}`);
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('DAY_NOT_FOUND');
    }
  });

  it('datos no válidos → 400; curso sin calendario → 404', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    const outside = await teacher.post(`/school-calendar/${YEAR}/days`, {
      ...extraDay,
      from: '2027-09-10',
      to: undefined,
    });
    expect(outside.status).toBe(400);
    expect(errorOf(outside).code).toBe('OUT_OF_ACADEMIC_YEAR');
    const reversed = await teacher.post(`/school-calendar/${YEAR}/days`, {
      ...extraDay,
      to: '2027-02-01',
    });
    expect(reversed.status).toBe(400);
    const official = await teacher.post(`/school-calendar/${YEAR}/days`, {
      ...extraDay,
      source: 'official',
    });
    expect(official.status).toBe(400);
    const missing = await teacher.post('/school-calendar/2030-2031/days', {
      ...extraDay,
      from: '2031-02-15',
      to: undefined,
    });
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe('SCHOOL_CALENDAR_NOT_FOUND');
  });
});
