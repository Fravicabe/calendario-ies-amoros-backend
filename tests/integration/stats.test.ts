import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Session } from '../../src/modules/auth/session.model.js';
import { Entry, EntryChange } from '../../src/modules/entries/model.js';
import { SchoolCalendar } from '../../src/modules/school-calendar/model.js';
import { Settings } from '../../src/modules/settings/model.js';
import { getStats } from '../../src/modules/stats/service.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados. «Hoy» es el domingo 6 de diciembre de 2026 (hora de España).
const { app } = buildApi();
const NOW = new Date('2026-12-06T10:00:00Z');
const deps = { now: () => NOW };
const DAY_MS = 86_400_000;

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Settings.syncIndexes(),
    SchoolCalendar.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/** Entrada creada en una fecha concreta (sin que Mongoose ponga la hora actual). */
async function entry(fields: {
  type: 'exam' | 'assignment' | 'event' | 'personal_note';
  date: string;
  courseId?: Types.ObjectId;
  subjectId?: Types.ObjectId;
  authorId: Types.ObjectId;
  createdOn: string;
  deleted?: boolean;
}) {
  const createdAt = new Date(`${fields.createdOn}T09:00:00Z`);
  const [doc] = await Entry.create(
    [
      {
        type: fields.type,
        title: `${fields.type} ${fields.date}`,
        date: fields.date,
        endDate: fields.date,
        ...(fields.courseId ? { courseId: fields.courseId } : {}),
        ...(fields.subjectId ? { subjectId: fields.subjectId } : {}),
        authorId: fields.authorId,
        visibility: fields.type === 'personal_note' ? 'private' : 'course',
        deletedAt: fields.deleted ? createdAt : null,
        createdAt,
        updatedAt: createdAt,
      },
    ],
    { timestamps: false },
  );
  if (!doc) throw new Error('No se creó la entrada');
  return doc;
}

describe('GET /stats', () => {
  it('solo la administración puede verlas', async () => {
    const [admin, profe, alumna] = await Promise.all([
      newUser('admin', 'Jefatura'),
      newUser('teacher', 'Profe'),
      newUser('student', 'Alumna'),
    ]);
    const anon = await clientFor(app);
    expect((await anon.get('/stats')).status).toBe(401);
    for (const user of [profe, alumna]) {
      const res = await (await clientFor(app, user)).get('/stats');
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
    const res = await (await clientFor(app, admin)).get('/stats?academicYear=2026-2027');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      academicYear: '2026-2027',
      workload: { courses: [] },
      bySubject: [],
      subjectsByCourse: [],
    });
  });

  it('rechaza un curso académico mal escrito', async () => {
    const admin = await newUser('admin', 'Jefatura');
    const res = await (await clientFor(app, admin)).get('/stats?academicYear=2026-2028');
    expect(res.status).toBe(400);
  });
});

describe('cálculo de las estadísticas', () => {
  async function setup() {
    const [tutora, profe, activa, invitada] = await Promise.all([
      newUser('teacher', 'Tutora'),
      newUser('teacher', 'Profe'),
      newUser('student', 'Alumna activa'),
      User.create({ name: 'Alumna invitada', email: 'invitada@alu.edu.gva.es', role: 'student' }),
    ]);
    // Profesorado invitado: uno hace 10 días (sin entrar, aviso) y otro hace 2.
    await User.create(
      [
        {
          name: 'Invitado antiguo',
          email: 'antiguo@edu.gva.es',
          role: 'teacher',
          createdAt: new Date(NOW.getTime() - 10 * DAY_MS),
          updatedAt: new Date(NOW.getTime() - 10 * DAY_MS),
        },
      ],
      { timestamps: false },
    );
    await User.create({
      name: 'Invitado reciente',
      email: 'reciente@edu.gva.es',
      role: 'teacher',
      createdAt: new Date(NOW.getTime() - 2 * DAY_MS),
    });
    const daw = await newCourse('1º DAW', { tutorId: tutora._id });
    const smr = await newCourse('2º SMR');
    const viejo = await newCourse('Archivado', { archived: true });
    const servidor = await newSubject('Entorno servidor', [daw._id], [profe._id]);
    const redes = await newSubject('Redes', [smr._id], [profe._id]);
    await Promise.all([enroll(activa._id, daw._id), enroll(invitada._id, smr._id)]);
    return { profe, daw, smr, viejo, servidor, redes };
  }

  it('cuenta la carga por semana, la antelación, las asignaturas, las cuentas y los avisos', async () => {
    const { profe, daw, smr, viejo, servidor, redes } = await setup();
    const author = profe._id;
    const exam = (date: string, createdOn: string, courseId = daw._id, subjectId = servidor._id) =>
      entry({ type: 'exam', date, courseId, subjectId, authorId: author, createdOn });

    // Semana del 14 al 20: 4 exámenes en 1º DAW (el límite por defecto es 3).
    const movido = await exam('2026-12-14', '2026-11-30');
    await exam('2026-12-15', '2026-12-05');
    await exam('2026-12-16', '2026-12-05');
    await exam('2026-12-17', '2026-12-10');
    // Uno ya pasado, avisado con 19 días.
    await exam('2026-11-20', '2026-11-01');
    // 2º SMR: un examen y una entrega en el puente de la Inmaculada (8 de diciembre, festivo).
    await exam('2026-12-10', '2026-12-01', smr._id, redes._id);
    await entry({
      type: 'assignment',
      date: '2026-12-08',
      courseId: smr._id,
      subjectId: redes._id,
      authorId: author,
      createdOn: '2026-12-01',
    });
    await entry({
      type: 'event',
      date: '2026-12-11',
      courseId: daw._id,
      authorId: author,
      createdOn: '2026-12-02',
    });
    // No cuentan: borradas, notas personales ni cursos archivados.
    await entry({
      type: 'exam',
      date: '2026-12-18',
      courseId: daw._id,
      subjectId: servidor._id,
      authorId: author,
      createdOn: '2026-12-01',
      deleted: true,
    });
    await entry({
      type: 'personal_note',
      date: '2026-12-09',
      authorId: author,
      createdOn: '2026-12-01',
    });
    await exam('2026-12-15', '2026-12-01', viejo._id);

    await EntryChange.create({
      entryId: movido._id,
      actorId: author,
      action: 'update',
      changes: [{ field: 'date', from: '2026-12-11', to: '2026-12-14' }],
      at: new Date('2026-12-03T10:00:00Z'),
    });

    const stats = await getStats('2026-2027', deps);

    expect(stats.today).toBe('2026-12-06');
    expect(stats.upcoming.next30Days).toEqual({ exams: 5, assignments: 1, events: 1 });
    expect(stats.upcoming.previous30Days).toEqual({ exams: 1, assignments: 0, events: 0 });

    // La tabla empieza en la semana de hoy (lunes 30 de noviembre).
    expect(stats.workload.weeks.map((w) => w.start)).toEqual([
      '2026-11-30',
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
      '2026-12-28',
      '2027-01-04',
    ]);
    expect(stats.workload.courses.map((c) => c.name)).toEqual(['1º DAW', '2º SMR']);
    const [dawRow, smrRow] = stats.workload.courses;
    expect(dawRow?.cells[2]).toEqual({ exams: 4, assignments: 0, overloaded: true });
    // La entrega en festivo suma a la carga (el trabajo se hace igual); el examen del jueves 10 también.
    expect(smrRow?.cells[1]).toEqual({ exams: 1, assignments: 1, overloaded: false });

    expect(stats.alerts.overloadedWeeks).toEqual([
      expect.objectContaining({ name: '1º DAW', start: '2026-12-14', exams: 4 }),
    ]);
    // La entrega en festivo no avisa: entregar en un día sin clase es normal.
    expect(stats.alerts.nonLectiveEntries).toEqual([]);
    expect(stats.alerts.coursesWithoutTutor).toEqual([{ courseId: smr.id, name: '2º SMR' }]);
    expect(stats.alerts.staleInvitations).toBe(1);

    // Antelación en días: 14, 10, 11, 7 y 19 en 1º DAW y 9 en 2º SMR → mediana 10,5.
    expect(stats.leadTime.medianDays).toBe(10.5);
    expect(stats.leadTime.courses).toEqual([
      expect.objectContaining({ name: '1º DAW', exams: 5, withSevenDaysNotice: 5, rescheduled: 1 }),
      expect.objectContaining({ name: '2º SMR', exams: 1, withSevenDaysNotice: 1, rescheduled: 0 }),
    ]);

    expect(stats.bySubject).toEqual([
      { subjectId: servidor.id, name: 'Entorno servidor', exams: 5, assignments: 0 },
      { subjectId: redes.id, name: 'Redes', exams: 1, assignments: 1 },
    ]);

    // 8 semanas hasta la de hoy, según el día en que se crearon.
    expect(stats.publishedByWeek).toHaveLength(8);
    expect(stats.publishedByWeek.at(-1)).toEqual({
      week: '2026-W49',
      start: '2026-11-30',
      count: 6,
    });

    // Profesorado: Tutora y Profe activos, dos invitados. Alumnado matriculado: uno de cada.
    expect(stats.accounts).toEqual({
      teachers: { active: 2, invited: 2 },
      students: { active: 1, invited: 1 },
    });
  });

  it('avisa de los exámenes en un día sin clase, no de las entregas', async () => {
    const { profe, smr, redes } = await setup();
    for (const type of ['exam', 'assignment'] as const) {
      await entry({
        type,
        date: '2026-12-08',
        courseId: smr._id,
        subjectId: redes._id,
        authorId: profe._id,
        createdOn: '2026-12-01',
      });
    }

    const stats = await getStats('2026-2027', deps);

    expect(stats.alerts.nonLectiveEntries).toEqual([
      { courseId: smr.id, name: '2º SMR', date: '2026-12-08', type: 'exam' },
    ]);
  });

  it('divide las asignaturas por curso, también las comunes a varios cursos', async () => {
    const { profe, daw, smr, viejo, servidor, redes } = await setup();
    const ipe = await newSubject('IPE', [daw._id, smr._id], [profe._id]);
    const add = (
      type: 'exam' | 'assignment',
      date: string,
      courseId: Types.ObjectId,
      subjectId: Types.ObjectId,
    ) => entry({ type, date, courseId, subjectId, authorId: profe._id, createdOn: '2026-12-01' });
    await add('exam', '2026-12-14', daw._id, servidor._id);
    await add('assignment', '2026-12-15', daw._id, servidor._id);
    await add('exam', '2026-12-16', daw._id, ipe._id);
    await add('exam', '2026-12-17', daw._id, ipe._id);
    await add('exam', '2026-12-14', smr._id, ipe._id);
    await add('assignment', '2026-12-15', smr._id, redes._id);
    // No cuentan: los cursos archivados.
    await add('exam', '2026-12-14', viejo._id, ipe._id);

    const stats = await getStats('2026-2027', deps);

    expect(stats.subjectsByCourse).toEqual([
      {
        courseId: daw.id,
        name: '1º DAW',
        subjects: [
          { subjectId: ipe.id, name: 'IPE', exams: 2, assignments: 0 },
          { subjectId: servidor.id, name: 'Entorno servidor', exams: 1, assignments: 1 },
        ],
      },
      {
        courseId: smr.id,
        name: '2º SMR',
        subjects: [
          { subjectId: ipe.id, name: 'IPE', exams: 1, assignments: 0 },
          { subjectId: redes.id, name: 'Redes', exams: 0, assignments: 1 },
        ],
      },
    ]);
    // El total del centro suma los dos cursos.
    expect(stats.bySubject[0]).toEqual({
      subjectId: ipe.id,
      name: 'IPE',
      exams: 3,
      assignments: 0,
    });
  });

  it('un curso sin exámenes ni entregas sale con la lista vacía', async () => {
    const { daw, smr } = await setup();
    const stats = await getStats('2026-2027', deps);
    expect(stats.subjectsByCourse).toEqual([
      { courseId: daw.id, name: '1º DAW', subjects: [] },
      { courseId: smr.id, name: '2º SMR', subjects: [] },
    ]);
  });

  it('sin año, usa el curso académico de hoy', async () => {
    const stats = await getStats(undefined, deps);
    expect(stats.academicYear).toBe('2026-2027');
    expect(stats.leadTime.medianDays).toBeNull();
  });
});
