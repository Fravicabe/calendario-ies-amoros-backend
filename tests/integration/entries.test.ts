import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { Entry, EntryChange } from '../../src/modules/entries/model.js';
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

// Solo datos inventados.
const { app } = buildApi();

interface EntryBody {
  id: string;
  type: string;
  title: string;
  description?: string;
  date: string;
  endDate: string;
  time?: string;
  link?: string;
  courseId?: string;
  subjectId?: string;
  authorId: string;
  visibility: string;
  hidden: boolean;
  canEdit: boolean;
}
interface HistoryBody {
  items: {
    action: string;
    actor: { id: string; name: string };
    changes: { field: string; from: string | null; to: string | null }[];
  }[];
  nextCursor: string | null;
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

/**
 * 1º DAW con dos asignaturas: `profe` imparte Programación y `otro` imparte BD. `tutor` es el
 * tutor; `alumno` está matriculado y `delegado` es delegado. 2º DAW es otro curso.
 */
async function setup() {
  const [profe, otro, tutor, alumno, delegado] = await Promise.all([
    newUser('teacher', 'Profe Programación'),
    newUser('teacher', 'Profe BD'),
    newUser('teacher', 'Tutora'),
    newUser('student', 'Alumno'),
    newUser('student', 'Delegada'),
  ]);
  const course = await newCourse('1º DAW', { tutorId: tutor._id, delegateId: delegado._id });
  const other = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [course._id], [profe._id]);
  const bd = await newSubject('BD', [course._id], [otro._id]);
  const ajena = await newSubject('Despliegue', [other._id], [profe._id]);
  await Promise.all([enroll(alumno._id, course._id), enroll(delegado._id, course._id)]);
  const clients = {
    profe: await clientFor(app, profe),
    otro: await clientFor(app, otro),
    tutor: await clientFor(app, tutor),
    alumno: await clientFor(app, alumno),
    delegado: await clientFor(app, delegado),
    admin: await clientFor(app, await newUser('admin')),
  };
  return { course, other, prog, bd, ajena, users: { profe, alumno, delegado }, ...clients };
}

const exam = (courseId: string, subjectId: string) => ({
  type: 'exam',
  title: 'Examen tema 3',
  description: 'Bucles y funciones',
  date: '2026-11-17',
  time: '09:30',
  courseId,
  subjectId,
});

describe('POST /entries', () => {
  it('el profesor crea un examen de su asignatura; queda en el historial', async () => {
    const s = await setup();
    const res = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    expect(res.status).toBe(201);
    const body = res.body as EntryBody;
    expect(body).toMatchObject({
      type: 'exam',
      title: 'Examen tema 3',
      date: '2026-11-17',
      endDate: '2026-11-17',
      time: '09:30',
      courseId: s.course.id,
      subjectId: s.prog.id,
      authorId: s.users.profe.id,
      visibility: 'course',
      hidden: false,
      canEdit: true,
    });
    const history = await EntryChange.find({ entryId: body.id }).lean();
    expect(history).toHaveLength(1);
    expect(history[0]?.action).toBe('create');
    expect(history[0]?.changes.map((c) => c.field)).toEqual(
      expect.arrayContaining(['title', 'date', 'time', 'visibility']),
    );
  });

  it('una asignatura que no imparte, otro curso o el alumnado → 404', async () => {
    const s = await setup();
    // BD es de otro profesor.
    expect((await s.profe.post('/entries', exam(s.course.id, s.bd.id))).status).toBe(404);
    // Despliegue la imparte, pero en 2º DAW, no en 1º.
    expect((await s.profe.post('/entries', exam(s.course.id, s.ajena.id))).status).toBe(404);
    expect((await s.alumno.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(404);
    expect((await s.delegado.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(404);
    expect((await s.admin.post('/entries', exam(s.course.id, s.prog.id))).status).toBe(404);
    expect(await Entry.countDocuments()).toBe(0);
  });

  it('eventos: el profesorado del curso, también el tutor; con o sin asignatura', async () => {
    const s = await setup();
    const event = {
      type: 'event',
      title: 'Charla de empresa',
      date: '2026-11-20',
      endDate: '2026-11-21',
      courseId: s.course.id,
    };
    const res = await s.tutor.post('/entries', event);
    expect(res.status).toBe(201);
    expect((res.body as EntryBody).endDate).toBe('2026-11-21');
    expect((await s.otro.post('/entries', { ...event, subjectId: s.bd.id })).status).toBe(201);
    // Una asignatura que no es de ese curso.
    const wrong = await s.otro.post('/entries', { ...event, subjectId: s.ajena.id });
    expect(wrong.status).toBe(400);
    expect(errorOf(wrong).code).toBe('INVALID_SUBJECT');
    expect((await s.alumno.post('/entries', event)).status).toBe(404);
  });

  it('notas del grupo: solo delegado o subdelegado; notas personales: cualquiera, sin curso', async () => {
    const s = await setup();
    const groupNote = {
      type: 'group_note',
      title: 'Traer bata al laboratorio',
      date: '2026-11-18',
      courseId: s.course.id,
      visibility: 'teachers',
    };
    expect((await s.delegado.post('/entries', groupNote)).status).toBe(201);
    expect((await s.alumno.post('/entries', groupNote)).status).toBe(404);
    expect((await s.profe.post('/entries', groupNote)).status).toBe(404);

    const note = { type: 'personal_note', title: 'Repasar', date: '2026-11-16' };
    for (const client of [s.alumno, s.profe, s.admin]) {
      const res = await client.post('/entries', note);
      expect(res.status).toBe(201);
      expect((res.body as EntryBody).visibility).toBe('private');
    }
    // Las notas personales no van al historial.
    expect(await EntryChange.countDocuments()).toBe(1);
  });

  it('datos que no encajan con el tipo → 400', async () => {
    const s = await setup();
    const bad = [
      // Examen sin asignatura.
      { ...exam(s.course.id, s.prog.id), subjectId: undefined },
      // Examen "solo profesorado".
      { ...exam(s.course.id, s.prog.id), visibility: 'teachers' },
      // Evento sin curso.
      { type: 'event', title: 'X', date: '2026-11-20' },
      // Nota personal con curso o pública.
      { type: 'personal_note', title: 'X', date: '2026-11-20', courseId: s.course.id },
      { type: 'personal_note', title: 'X', date: '2026-11-20', visibility: 'course' },
      // Final antes del inicio, hora mal escrita, título vacío, campo desconocido.
      { ...exam(s.course.id, s.prog.id), endDate: '2026-11-16' },
      { ...exam(s.course.id, s.prog.id), time: '9:30' },
      { ...exam(s.course.id, s.prog.id), title: '   ' },
      { ...exam(s.course.id, s.prog.id), hidden: true },
    ];
    for (const body of bad) {
      const res = await s.profe.post('/entries', body);
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
  });

  it('fuera del año académico del curso → 400; curso archivado → 409', async () => {
    const s = await setup();
    const outside = await s.profe.post('/entries', {
      ...exam(s.course.id, s.prog.id),
      date: '2027-09-10',
    });
    expect(outside.status).toBe(400);
    expect(errorOf(outside).code).toBe('OUT_OF_ACADEMIC_YEAR');

    await Course.updateOne({ _id: s.course._id }, { archived: true });
    const archived = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    expect(archived.status).toBe(409);
    expect(errorOf(archived).code).toBe('COURSE_ARCHIVED');
  });
});

describe('fechas sensatas (duración y notas personales)', () => {
  const note = (date: string, endDate?: string) => ({
    type: 'personal_note',
    title: 'Mi nota',
    date,
    ...(endDate === undefined ? {} : { endDate }),
  });

  it('una nota personal de 2000 años → 400 ENTRY_TOO_LONG; 92 días sí caben', async () => {
    const s = await setup();
    const huge = await s.alumno.post('/entries', note('2026-11-20', '4026-11-20'));
    expect([huge.status, errorOf(huge).code]).toEqual([400, 'ENTRY_TOO_LONG']);
    const tooLong = await s.alumno.post('/entries', note('2026-11-20', '2027-02-21'));
    expect(errorOf(tooLong).code).toBe('ENTRY_TOO_LONG');
    // Del 20 de noviembre al 19 de febrero: 92 días justos.
    const longest = await s.alumno.post('/entries', note('2026-11-20', '2027-02-19'));
    expect(longest.status).toBe(201);
  });

  it('una nota personal lejos del curso actual → 400 OUT_OF_RANGE', async () => {
    const s = await setup();
    // «Hoy» en los tests es noviembre de 2026: se admite del curso 2025-2026 al 2027-2028.
    for (const date of ['1026-01-01', '2025-08-31', '2028-09-01', '9999-12-31']) {
      const res = await s.alumno.post('/entries', note(date));
      expect([res.status, errorOf(res).code], date).toEqual([400, 'OUT_OF_RANGE']);
    }
    for (const date of ['2025-09-01', '2028-08-31']) {
      expect((await s.alumno.post('/entries', note(date))).status, date).toBe(201);
    }
  });

  it('un evento del curso tampoco dura más de 92 días', async () => {
    const s = await setup();
    const res = await s.tutor.post('/entries', {
      type: 'event',
      title: 'Prácticas',
      date: '2026-09-15',
      endDate: '2027-06-20',
      courseId: s.course.id,
    });
    expect([res.status, errorOf(res).code]).toEqual([400, 'ENTRY_TOO_LONG']);
  });

  it('al editar se comprueban las fechas nuevas, no las que no cambian', async () => {
    const s = await setup();
    const created = (await s.alumno.post('/entries', note('2026-11-20'))).body as EntryBody;
    const path = `/entries/${created.id}`;
    const longer = await s.alumno.patch(path, { endDate: '3026-11-20' });
    expect(errorOf(longer).code).toBe('ENTRY_TOO_LONG');
    const far = await s.alumno.patch(path, { date: '3026-11-20' });
    expect(errorOf(far).code).toBe('OUT_OF_RANGE');

    // Una nota antigua guardada antes del límite se puede seguir retocando o acortar.
    await Entry.updateOne({ _id: created.id }, { endDate: '4026-11-20' });
    expect((await s.alumno.patch(path, { title: 'Renombrada' })).status).toBe(200);
    const fixed = await s.alumno.patch(path, { endDate: null });
    expect([fixed.status, (fixed.body as EntryBody).endDate]).toEqual([200, '2026-11-20']);
  });
});

describe('PATCH y DELETE /entries/:id', () => {
  async function withExam() {
    const s = await setup();
    const res = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    return { ...s, entry: res.body as EntryBody, path: `/entries/${(res.body as EntryBody).id}` };
  }

  it('el autor la edita; el historial guarda antes y después', async () => {
    const s = await withExam();
    const res = await s.profe.patch(s.path, {
      title: 'Examen tema 3 y 4',
      date: '2026-11-19',
      time: null,
      description: '',
    });
    expect(res.status).toBe(200);
    const body = res.body as EntryBody;
    expect(body).toMatchObject({ title: 'Examen tema 3 y 4', date: '2026-11-19' });
    // Un solo día sigue siéndolo al moverlo; hora y descripción quitadas.
    expect(body.endDate).toBe('2026-11-19');
    expect(body.time).toBeUndefined();
    expect(body.description).toBeUndefined();

    const history = await s.tutor.get(`${s.path}/history`);
    expect(history.status).toBe(200);
    const items = (history.body as HistoryBody).items;
    expect(items.map((i) => i.action)).toEqual(['create', 'update']);
    expect(items[1]?.actor.name).toBe('Profe Programación');
    expect(items[1]?.changes).toEqual(
      expect.arrayContaining([
        { field: 'title', from: 'Examen tema 3', to: 'Examen tema 3 y 4' },
        { field: 'date', from: '2026-11-17', to: '2026-11-19' },
        { field: 'endDate', from: '2026-11-17', to: '2026-11-19' },
        { field: 'time', from: '09:30', to: null },
        { field: 'description', from: 'Bucles y funciones', to: null },
      ]),
    );
  });

  it('sin cambios reales no escribe historial; cuerpo vacío → 400', async () => {
    const s = await withExam();
    expect((await s.profe.patch(s.path, { title: 'Examen tema 3' })).status).toBe(200);
    expect(await EntryChange.countDocuments({ entryId: s.entry.id })).toBe(1);
    expect((await s.profe.patch(s.path, {})).status).toBe(400);
  });

  it('nadie más la edita ni la borra → 404', async () => {
    const s = await withExam();
    for (const client of [s.otro, s.tutor, s.alumno, s.admin]) {
      expect((await client.patch(s.path, { title: 'Otro' })).status).toBe(404);
      expect((await client.delete(s.path)).status).toBe(404);
    }
    expect((await s.profe.patch('/entries/no-es-un-id', { title: 'X' })).status).toBe(404);
  });

  it('un examen no puede pasar a "solo profesorado"; fecha final anterior → 400', async () => {
    const s = await withExam();
    expect((await s.profe.patch(s.path, { visibility: 'teachers' })).status).toBe(400);
    expect((await s.profe.patch(s.path, { endDate: '2026-11-10' })).status).toBe(400);
  });

  it('si deja de impartir la asignatura, ya no puede editarla', async () => {
    const s = await withExam();
    await s.prog.updateOne({ teacherIds: [] });
    expect((await s.profe.patch(s.path, { title: 'Otro' })).status).toBe(404);
  });

  it('borrar es lógico: desaparece, pero el historial sigue', async () => {
    const s = await withExam();
    expect((await s.profe.delete(s.path)).status).toBe(204);
    expect((await s.profe.delete(s.path)).status).toBe(404);
    expect((await s.profe.patch(s.path, { title: 'X' })).status).toBe(404);
    expect(await Entry.countDocuments({ deletedAt: null })).toBe(0);

    const history = await s.tutor.get(`${s.path}/history`);
    expect((history.body as HistoryBody).items.map((i) => i.action)).toEqual(['create', 'delete']);
  });

  it('dos ediciones a la vez: una gana y la otra recibe 409 ENTRY_CHANGED o se aplica después', async () => {
    const s = await withExam();
    const results = await Promise.all([
      s.profe.patch(s.path, { title: 'Versión A' }),
      s.profe.patch(s.path, { title: 'Versión B' }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect([
      [200, 200],
      [200, 409],
    ]).toContainEqual(statuses);
    for (const r of results.filter((x) => x.status === 409)) {
      expect(errorOf(r).code).toBe('ENTRY_CHANGED');
    }
    // El historial cuadra con lo que se guardó: cada cambio parte del valor anterior.
    const changes = await EntryChange.find({ entryId: s.entry.id, action: 'update' })
      .sort({ _id: 1 })
      .lean();
    let title = 'Examen tema 3';
    for (const change of changes) {
      expect(change.changes[0]?.from).toBe(title);
      title = change.changes[0]?.to ?? '';
    }
    expect((await Entry.findById(s.entry.id).lean())?.title).toBe(title);
  });
});

describe('cambiar el tipo al editar', () => {
  it('examen → entrega → evento → examen; queda en el historial', async () => {
    const s = await setup();
    const res = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    const path = `/entries/${(res.body as EntryBody).id}`;

    const toAssignment = await s.profe.patch(path, { type: 'assignment' });
    expect(toAssignment.status).toBe(200);
    expect(toAssignment.body).toMatchObject({ type: 'assignment', subjectId: s.prog.id });
    // Un evento conserva la asignatura; y de evento se puede volver a examen.
    expect((await s.profe.patch(path, { type: 'event' })).body).toMatchObject({ type: 'event' });
    expect((await s.profe.patch(path, { type: 'exam', title: 'Examen final' })).body).toMatchObject(
      { type: 'exam', title: 'Examen final', subjectId: s.prog.id },
    );

    const history = await s.tutor.get(`${path}/history`);
    const items = (history.body as HistoryBody).items;
    expect(items.map((i) => i.action)).toEqual(['create', 'update', 'update', 'update']);
    expect(items[1]?.changes).toEqual([{ field: 'type', from: 'exam', to: 'assignment' }]);
    expect(items[3]?.changes).toEqual(
      expect.arrayContaining([{ field: 'type', from: 'event', to: 'exam' }]),
    );
  });

  it('un evento sin asignatura no pasa a examen; las notas no cambian de tipo → 400', async () => {
    const s = await setup();
    const event = await s.tutor.post('/entries', {
      type: 'event',
      title: 'Excursión',
      date: '2026-11-20',
      courseId: s.course.id,
    });
    const eventPath = `/entries/${(event.body as EntryBody).id}`;
    expect((await s.tutor.patch(eventPath, { type: 'exam' })).status).toBe(400);
    expect((await s.tutor.patch(eventPath, { type: 'assignment' })).status).toBe(400);

    const note = await s.delegado.post('/entries', {
      type: 'group_note',
      title: 'Traer bata',
      date: '2026-11-20',
      courseId: s.course.id,
    });
    const notePath = `/entries/${(note.body as EntryBody).id}`;
    expect((await s.delegado.patch(notePath, { type: 'event' })).status).toBe(400);
    const personal = await s.alumno.post('/entries', {
      type: 'personal_note',
      title: 'Repasar',
      date: '2026-11-20',
    });
    const personalPath = `/entries/${(personal.body as EntryBody).id}`;
    expect((await s.alumno.patch(personalPath, { type: 'exam' })).status).toBe(400);
    expect((await s.alumno.patch(personalPath, { type: 'group_note' })).status).toBe(400);
  });

  it('quien no puede editarla tampoco le cambia el tipo → 404', async () => {
    const s = await setup();
    const res = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    const path = `/entries/${(res.body as EntryBody).id}`;
    for (const client of [s.otro, s.tutor, s.alumno, s.delegado, s.admin]) {
      expect((await client.patch(path, { type: 'assignment' })).status).toBe(404);
    }
    expect((await Entry.findById((res.body as EntryBody).id).lean())?.type).toBe('exam');
  });
});

describe('enlace de la entrada', () => {
  it('se guarda, se cambia y se quita, y queda en el historial', async () => {
    const s = await setup();
    const link = 'https://aules.edu.gva.es/fp/mod/assign/view.php?id=123';
    const created = await s.profe.post('/entries', { ...exam(s.course.id, s.prog.id), link });
    expect(created.status).toBe(201);
    expect((created.body as EntryBody).link).toBe(link);
    const path = `/entries/${(created.body as EntryBody).id}`;

    const other = 'https://moodle.example.test/curso/42';
    expect(((await s.profe.patch(path, { link: other })).body as EntryBody).link).toBe(other);
    const removed = await s.profe.patch(path, { link: null });
    expect((removed.body as EntryBody).link).toBeUndefined();

    const history = await EntryChange.find({ entryId: (created.body as EntryBody).id }).lean();
    expect(history.flatMap((h) => h.changes.filter((c) => c.field === 'link'))).toEqual([
      expect.objectContaining({ from: null, to: link }),
      expect.objectContaining({ from: link, to: other }),
      expect.objectContaining({ from: other, to: null }),
    ]);
  });

  it('un enlace que no es https → 400', async () => {
    const s = await setup();
    const res = await s.profe.post('/entries', {
      ...exam(s.course.id, s.prog.id),
      link: 'javascript:alert(1)',
    });
    expect(res.status).toBe(400);
    expect(await Entry.countDocuments()).toBe(0);
  });
});

describe('GET /entries/:id/history', () => {
  it('solo el profesorado del curso; las notas personales no tienen historial', async () => {
    const s = await setup();
    const created = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    const path = `/entries/${(created.body as EntryBody).id}/history`;
    expect((await s.otro.get(path)).status).toBe(200);
    for (const client of [s.alumno, s.delegado, s.admin]) {
      expect((await client.get(path)).status).toBe(404);
    }

    const note = await s.profe.post('/entries', {
      type: 'personal_note',
      title: 'Privada',
      date: '2026-11-16',
    });
    expect((await s.profe.get(`/entries/${(note.body as EntryBody).id}/history`)).status).toBe(404);
  });

  it('pagina los cambios', async () => {
    const s = await setup();
    const created = await s.profe.post('/entries', exam(s.course.id, s.prog.id));
    const id = (created.body as EntryBody).id;
    for (const title of ['A', 'B', 'C']) await s.profe.patch(`/entries/${id}`, { title });
    const first = (await s.profe.get(`/entries/${id}/history?limit=2`)).body as HistoryBody;
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const second = (
      await s.profe.get(`/entries/${id}/history?limit=2&cursor=${first.nextCursor ?? ''}`)
    ).body as HistoryBody;
    expect(second.items.map((i) => i.action)).toEqual(['update', 'update']);
    expect(second.nextCursor).toBeNull();
  });
});

describe('modelo Entry', () => {
  it('rechaza un final anterior al inicio aunque se salte la API', async () => {
    const author = await newUser('teacher');
    await expect(
      Entry.create({
        type: 'personal_note',
        title: 'X',
        date: '2026-11-17',
        endDate: '2026-11-16',
        authorId: author._id,
        visibility: 'private',
      }),
    ).rejects.toThrow(/endDate/);
  });
});
