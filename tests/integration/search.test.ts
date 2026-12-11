import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Entry } from '../../src/modules/entries/model.js';
import { MAX_SEARCH_RESULTS } from '../../src/modules/entries/schemas.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, newCourse, newSubject, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const { app } = buildApi();

interface SearchBody {
  items: { title: string; type: string; date: string }[];
  subjects: { id: string; name: string }[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

// La búsqueda mira el curso académico de hoy: las entradas van con la fecha de hoy.
const TODAY = new Date().toISOString().slice(0, 10);
const titles = (res: { body: unknown }) => (res.body as SearchBody).items.map((i) => i.title);
const search = (q: string, extra = '') => `/calendar/search?q=${encodeURIComponent(q)}${extra}`;

/** 1º DAW (Programación, BD) y 2º DAW. `alumno` está en 1º solo con Programación. */
async function setup() {
  const [profe, alumno, ajeno, jefa] = await Promise.all([
    newUser('teacher', 'Profe'),
    newUser('student', 'Alumno'),
    newUser('student', 'De 2º'),
    newUser('teacher', 'Jefa'),
  ]);
  await User.updateOne(
    { _id: jefa._id },
    { headOfStudies: { grantedBy: profe._id, grantedAt: new Date() } },
  );
  const primero = await newCourse('1º DAW');
  const segundo = await newCourse('2º DAW');
  const prog = await newSubject('Programación', [primero._id], [profe._id]);
  const bd = await newSubject('BD', [primero._id], [profe._id]);
  await Promise.all([
    Enrollment.create({ studentId: alumno._id, courseId: primero._id, subjectIds: [prog._id] }),
    Enrollment.create({ studentId: ajeno._id, courseId: segundo._id }),
  ]);
  const entry = (title: string, extra: Record<string, unknown>) => ({
    type: 'exam',
    title,
    date: TODAY,
    endDate: TODAY,
    authorId: profe._id,
    visibility: 'course',
    ...extra,
  });
  await Entry.insertMany([
    entry('Examen de Programación', { courseId: primero._id, subjectId: prog._id }),
    entry('EXAMEN de bases de datos', { courseId: primero._id, subjectId: bd._id }),
    entry('Exámen tema 3 (repaso)', { courseId: primero._id, subjectId: prog._id }),
    entry('Examen de 2º', { courseId: segundo._id }),
    entry('Examen borrado', { courseId: primero._id, deletedAt: new Date() }),
    entry('Examen oculto', {
      type: 'group_note',
      courseId: primero._id,
      authorId: ajeno._id,
      hidden: true,
    }),
    entry('Examen: mi nota', { type: 'personal_note', authorId: alumno._id }),
  ]);
  return {
    profe: await clientFor(app, profe),
    alumno: await clientFor(app, alumno),
    ajeno: await clientFor(app, ajeno),
    jefa: await clientFor(app, jefa),
    primero,
    segundo,
    prog,
  };
}

describe('GET /calendar/search', () => {
  it('el alumnado solo encuentra lo que ve en su calendario, sin tildes ni mayúsculas', async () => {
    const s = await setup();
    const res = await s.alumno.get(search('EXAMEN'));
    expect(res.status).toBe(200);
    // Sin BD (no está matriculado), sin 2º, sin borradas ni ocultas; con su nota personal.
    expect(titles(res).sort()).toEqual(
      ['Examen de Programación', 'Exámen tema 3 (repaso)', 'Examen: mi nota'].sort(),
    );
    expect((res.body as SearchBody).subjects).toEqual([
      { id: s.prog.id, name: 'Programación', color: 0 },
    ]);
  });

  it('los símbolos se buscan tal cual, no como expresión regular', async () => {
    const s = await setup();
    expect(titles(await s.profe.get(search('3 (rep')))).toEqual(['Exámen tema 3 (repaso)']);
    expect(titles(await s.profe.get(search('.*')))).toEqual([]);
  });

  it('el profesorado busca en sus cursos y puede limitarse a uno', async () => {
    const s = await setup();
    expect(titles(await s.profe.get(search('bases')))).toEqual(['EXAMEN de bases de datos']);
    expect(titles(await s.profe.get(search('examen de 2')))).toEqual([]);
    const one = await s.profe.get(search('examen', `&courseId=${s.primero.id}`));
    // También la nota oculta del grupo: el profesorado la ve.
    expect(titles(one)).toHaveLength(4);
  });

  it('la jefatura busca en todos los cursos', async () => {
    const s = await setup();
    expect(titles(await s.jefa.get(search('examen de 2')))).toEqual(['Examen de 2º']);
  });

  it('no deja buscar en cursos ajenos ni con textos demasiado cortos', async () => {
    const s = await setup();
    const ajeno = await s.ajeno.get(search('examen', `&courseId=${s.primero.id}`));
    expect(ajeno.status).toBe(404);
    const short = await s.alumno.get(search('e'));
    expect(short.status).toBe(400);
    expect(errorOf(short).code).toBe('VALIDATION_ERROR');
    const anon = await (await clientFor(app)).get(search('examen'));
    expect(anon.status).toBe(401);
  });

  it(`devuelve como mucho ${String(MAX_SEARCH_RESULTS)} resultados`, async () => {
    const s = await setup();
    const author = (await User.findOne({ name: 'Profe' }))?._id;
    await Entry.insertMany(
      Array.from({ length: MAX_SEARCH_RESULTS + 5 }, (_, i) => ({
        type: 'assignment',
        title: `Entrega ${String(i)}`,
        date: TODAY,
        endDate: TODAY,
        courseId: s.primero._id,
        authorId: author,
        visibility: 'course',
      })),
    );
    expect(titles(await s.profe.get(search('entrega')))).toHaveLength(MAX_SEARCH_RESULTS);
  });
});
