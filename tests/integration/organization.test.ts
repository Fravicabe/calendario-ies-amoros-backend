import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getActor, loadActorData } from '../../src/authz/index.js';
import { AppError } from '../../src/lib/errors.js';
import type { Mailer } from '../../src/lib/mailer.js';
import { RATE_LIMITS } from '../../src/lib/rate-limit.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { invitationLimitKey } from '../../src/modules/auth/invitation.service.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  YEAR,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const { app, mailer } = buildApi();
const missingId = new Types.ObjectId().toString();

interface CourseBody {
  id: string;
  name: string;
  tutorId: string | null;
  delegateId: string | null;
  subdelegateId: string | null;
  archived: boolean;
}
interface PageBody<T> {
  items: T[];
  nextCursor: string | null;
}
interface SubjectBody {
  id: string;
  courseIds: string[];
  teacherIds: string[];
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Course.syncIndexes(),
    Enrollment.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  mailer.sent.length = 0;
});

const asAdmin = async () => clientFor(app, await newUser('admin'));

describe('sin sesión', () => {
  it.each([
    ['get', '/courses'],
    ['get', '/subjects'],
    ['get', '/teachers'],
    ['post', '/courses'],
    ['post', '/teachers'],
  ] as const)('%s %s → 401', async (method, path) => {
    const anonymous = await clientFor(app);
    const res = await anonymous[method](path);
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('UNAUTHENTICATED');
  });
});

describe('/courses', () => {
  const daw = { name: '1º DAW', cycle: 'DAW', level: 'superior', academicYear: YEAR };

  it('la administración crea un curso con tutor', async () => {
    const admin = await asAdmin();
    const tutor = await newUser('teacher');
    const res = await admin.post('/courses', { ...daw, tutorId: tutor._id.toString() });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String) as string,
      ...daw,
      tutorId: tutor._id.toString(),
      delegateId: null,
      subdelegateId: null,
      archived: false,
    });
  });

  it('nombre repetido en el mismo año → 409 COURSE_EXISTS', async () => {
    const admin = await asAdmin();
    expect((await admin.post('/courses', daw)).status).toBe(201);
    const res = await admin.post('/courses', daw);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('COURSE_EXISTS');
    // Otro año académico sí se permite.
    expect((await admin.post('/courses', { ...daw, academicYear: '2027-2028' })).status).toBe(201);
  });

  it('un curso académico lejano → 400 OUT_OF_RANGE (solo el anterior, el actual y el siguiente)', async () => {
    const admin = await asAdmin();
    for (const academicYear of ['2024-2025', '2028-2029', '3026-3027']) {
      const res = await admin.post('/courses', { ...daw, academicYear });
      expect([res.status, errorOf(res).code], academicYear).toEqual([400, 'OUT_OF_RANGE']);
    }
    expect((await admin.post('/courses', { ...daw, academicYear: '2025-2026' })).status).toBe(201);
  });

  it.each([
    ['un alumno', 'student'],
    ['un administrador', 'admin'],
  ] as const)('el tutor no puede ser %s → 400 INVALID_TEACHER', async (_c, role) => {
    const admin = await asAdmin();
    const notTeacher = await newUser(role);
    const res = await admin.post('/courses', { ...daw, tutorId: notTeacher._id.toString() });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_TEACHER');
  });

  it('un profesor desactivado o inexistente no puede ser tutor', async () => {
    const admin = await asAdmin();
    const disabled = await newUser('teacher');
    await User.updateOne({ _id: disabled._id }, { status: 'disabled' });
    for (const tutorId of [disabled._id.toString(), missingId]) {
      const res = await admin.post('/courses', { ...daw, tutorId });
      expect(errorOf(res).code).toBe('INVALID_TEACHER');
    }
  });

  it('datos no válidos → 400 VALIDATION_ERROR', async () => {
    const admin = await asAdmin();
    const res = await admin.post('/courses', { ...daw, level: 'otro' });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_ERROR');
  });

  it('el profesorado y el alumnado no crean cursos → 403', async () => {
    for (const role of ['teacher', 'student'] as const) {
      const client = await clientFor(app, await newUser(role));
      const res = await client.post('/courses', daw);
      expect(res.status).toBe(403);
      expect(errorOf(res).code).toBe('FORBIDDEN');
    }
  });

  it('la administración y el profesorado listan; el alumnado no', async () => {
    await newCourse('1º DAW');
    await newCourse('2º DAW', { archived: true });
    await newCourse('1º SMR', { academicYear: '2027-2028' });

    const teacher = await clientFor(app, await newUser('teacher'));
    const res = await teacher.get('/courses');
    expect(res.status).toBe(200);
    const names = (res.body as PageBody<CourseBody>).items.map((c) => c.name);
    expect(names.sort()).toEqual(['1º DAW', '1º SMR']);

    const byYear = await teacher.get(`/courses?academicYear=${YEAR}`);
    expect((byYear.body as PageBody<CourseBody>).items.map((c) => c.name)).toEqual(['1º DAW']);
    const archived = await teacher.get('/courses?archived=true');
    expect((archived.body as PageBody<CourseBody>).items.map((c) => c.name)).toEqual(['2º DAW']);

    const student = await clientFor(app, await newUser('student'));
    expect((await student.get('/courses')).status).toBe(403);
  });

  it('pagina con cursor', async () => {
    for (const name of ['A', 'B', 'C']) await newCourse(name);
    const admin = await asAdmin();
    const first = (await admin.get('/courses?limit=2')).body as PageBody<CourseBody>;
    expect(first.items.map((c) => c.name)).toEqual(['A', 'B']);
    expect(first.nextCursor).not.toBeNull();
    const second = (await admin.get(`/courses?limit=2&cursor=${String(first.nextCursor)}`))
      .body as PageBody<CourseBody>;
    expect(second.items.map((c) => c.name)).toEqual(['C']);
    expect(second.nextCursor).toBeNull();
    expect((await admin.get('/courses?limit=500')).status).toBe(400);
  });

  it('PATCH cambia nombre, tutor y archiva; null quita el tutor', async () => {
    const admin = await asAdmin();
    const tutor = await newUser('teacher');
    const course = await newCourse('1º DAW');
    const path = `/courses/${course._id.toString()}`;

    let res = await admin.patch(path, { name: '1º DAW A', tutorId: tutor._id.toString() });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: '1º DAW A', tutorId: tutor._id.toString() });

    res = await admin.patch(path, { tutorId: null, archived: true, cycle: 'DAW2', level: 'medio' });
    expect(res.body).toMatchObject({
      tutorId: null,
      archived: true,
      cycle: 'DAW2',
      level: 'medio',
    });
    expect((await Course.findById(course._id))?.tutorId ?? null).toBeNull();
  });

  it('PATCH: curso inexistente o id incorrecto → 404; nombre repetido → 409', async () => {
    const admin = await asAdmin();
    await newCourse('1º DAW');
    const other = await newCourse('2º DAW');
    for (const id of [missingId, 'no-es-un-id']) {
      const res = await admin.patch(`/courses/${id}`, { name: 'X' });
      expect(res.status).toBe(404);
      expect(errorOf(res).code).toBe('COURSE_NOT_FOUND');
    }
    const dup = await admin.patch(`/courses/${other._id.toString()}`, { name: '1º DAW' });
    expect(dup.status).toBe(409);
    const badTutor = await admin.patch(`/courses/${other._id.toString()}`, { tutorId: missingId });
    expect(errorOf(badTutor).code).toBe('INVALID_TEACHER');
  });

  it('PATCH lo hace solo la administración', async () => {
    const course = await newCourse('1º DAW');
    const tutor = await newUser('teacher');
    await Course.updateOne({ _id: course._id }, { tutorId: tutor._id });
    const client = await clientFor(app, tutor);
    expect((await client.patch(`/courses/${course._id.toString()}`, { name: 'X' })).status).toBe(
      403,
    );
  });
});

describe('PUT /courses/:id/delegates', () => {
  async function setup() {
    const tutor = await newUser('teacher');
    const course = await newCourse('1º DAW', { tutorId: tutor._id });
    const [ana, berta, carla] = await Promise.all([
      newUser('student', 'Ana'),
      newUser('student', 'Berta'),
      newUser('student', 'Carla'),
    ]);
    await enroll(ana._id, course._id);
    await enroll(berta._id, course._id);
    return {
      tutor,
      course,
      ana,
      berta,
      carla,
      path: `/courses/${course._id.toString()}/delegates`,
    };
  }

  it('el tutor nombra delegado y subdelegado entre su alumnado', async () => {
    const { tutor, ana, berta, path } = await setup();
    const client = await clientFor(app, tutor);
    const res = await client.put(path, {
      delegateId: ana._id.toString(),
      subdelegateId: berta._id.toString(),
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      delegateId: ana._id.toString(),
      subdelegateId: berta._id.toString(),
    });

    // El delegado obtiene su papel en la siguiente petición.
    const delegate = await clientFor(app, ana);
    const me = await delegate.get('/auth/me');
    expect((me.body as { courses: { roles: string[] }[] }).courses[0]?.roles).toEqual([
      'student',
      'delegate',
    ]);

    const cleared = await client.put(path, { delegateId: null, subdelegateId: null });
    expect(cleared.body).toMatchObject({ delegateId: null, subdelegateId: null });
  });

  it('un alumno que no está matriculado en el curso → 400 NOT_ENROLLED', async () => {
    const { tutor, ana, carla, path } = await setup();
    const client = await clientFor(app, tutor);
    const res = await client.put(path, {
      delegateId: ana._id.toString(),
      subdelegateId: carla._id.toString(),
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('NOT_ENROLLED');
    // Un profesor tampoco puede ser delegado.
    const notStudent = await client.put(path, {
      delegateId: tutor._id.toString(),
      subdelegateId: null,
    });
    expect(errorOf(notStudent).code).toBe('NOT_ENROLLED');
  });

  it('la misma persona en los dos puestos → 400', async () => {
    const { tutor, ana, path } = await setup();
    const client = await clientFor(app, tutor);
    const id = ana._id.toString();
    const res = await client.put(path, { delegateId: id, subdelegateId: id });
    expect(res.status).toBe(400);
  });

  it('quien no es tutor del curso recibe 404, también la administración', async () => {
    const { tutor, course, ana, path } = await setup();
    const teacher = await newUser('teacher');
    await newSubject('BD', [course._id], [teacher._id]);
    for (const user of [teacher, ana, await newUser('admin')]) {
      const client = await clientFor(app, user);
      const res = await client.put(path, { delegateId: null, subdelegateId: null });
      expect(res.status).toBe(404);
    }
    const tutorClient = await clientFor(app, tutor);
    expect((await tutorClient.put(`/courses/${missingId}/delegates`, {})).status).toBe(404);
  });

  it('al cambiar de tutor, el anterior pierde el permiso al instante', async () => {
    const { tutor, course, path } = await setup();
    const client = await clientFor(app, tutor);
    const body = { delegateId: null, subdelegateId: null };
    expect((await client.put(path, body)).status).toBe(200);
    await Course.updateOne({ _id: course._id }, { tutorId: (await newUser('teacher'))._id });
    expect((await client.put(path, body)).status).toBe(404);
  });

  it('curso archivado → 409 COURSE_ARCHIVED', async () => {
    const { tutor, course, path } = await setup();
    await Course.updateOne({ _id: course._id }, { archived: true });
    const client = await clientFor(app, tutor);
    const res = await client.put(path, { delegateId: null, subdelegateId: null });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('COURSE_ARCHIVED');
  });
});

describe('/subjects', () => {
  it('un curso académico lejano → 400 OUT_OF_RANGE', async () => {
    const admin = await asAdmin();
    const res = await admin.post('/subjects', { name: 'Futuro', academicYear: '3026-3027' });
    expect([res.status, errorOf(res).code]).toEqual([400, 'OUT_OF_RANGE']);
  });

  it('la administración crea una asignatura común a varios cursos', async () => {
    const admin = await asAdmin();
    const [daw, smr] = await Promise.all([newCourse('1º DAW'), newCourse('1º SMR')]);
    const profe = await newUser('teacher');
    const res = await admin.post('/subjects', {
      name: 'IPE I',
      academicYear: YEAR,
      courseIds: [daw._id.toString(), smr._id.toString(), daw._id.toString()],
      teacherIds: [profe._id.toString()],
    });
    expect(res.status).toBe(201);
    const body = res.body as SubjectBody;
    expect(body.courseIds).toHaveLength(2);
    expect(body.teacherIds).toEqual([profe._id.toString()]);

    // El profesor pasa a ser profesor de los dos cursos.
    const teacher = await clientFor(app, profe);
    const me = await teacher.get('/auth/me');
    expect((me.body as { courses: unknown[] }).courses).toHaveLength(2);
  });

  it.each([
    ['de otro año académico', { academicYear: '2027-2028' }],
    ['archivado', { archived: true }],
  ])('rechaza un curso %s → 400 INVALID_COURSE', async (_c, extra) => {
    const admin = await asAdmin();
    const course = await newCourse('2º DAW', extra);
    const res = await admin.post('/subjects', {
      name: 'BD',
      academicYear: YEAR,
      courseIds: [course._id.toString()],
    });
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INVALID_COURSE');
  });

  it('rechaza profesorado que no es profesor → 400 INVALID_TEACHER', async () => {
    const admin = await asAdmin();
    const student = await newUser('student');
    const res = await admin.post('/subjects', {
      name: 'BD',
      academicYear: YEAR,
      teacherIds: [student._id.toString()],
    });
    expect(errorOf(res).code).toBe('INVALID_TEACHER');
  });

  it('lista con filtros por curso, profesor y año', async () => {
    const [daw, smr] = await Promise.all([newCourse('1º DAW'), newCourse('1º SMR')]);
    const [p1, p2] = await Promise.all([newUser('teacher'), newUser('teacher')]);
    await newSubject('BD', [daw._id], [p1._id]);
    await newSubject('SO', [smr._id], [p2._id]);
    await newSubject('IPE', [daw._id, smr._id], [p1._id, p2._id]);
    await newSubject('Antigua', [], [], '2025-2026');

    const teacher = await clientFor(app, p1);
    const names = async (query: string) =>
      ((await teacher.get(`/subjects${query}`)).body as PageBody<{ name: string }>).items
        .map((s) => s.name)
        .sort();
    expect(await names(`?courseId=${smr._id.toString()}`)).toEqual(['IPE', 'SO']);
    expect(await names(`?teacherId=${p1._id.toString()}`)).toEqual(['BD', 'IPE']);
    expect(await names(`?academicYear=${YEAR}`)).toEqual(['BD', 'IPE', 'SO']);
    expect(await names('')).toHaveLength(4);

    const student = await clientFor(app, await newUser('student'));
    expect((await student.get('/subjects')).status).toBe(403);
  });

  it('el alumnado lista las asignaturas de su curso, sin profesorado, y no las de otro', async () => {
    const [daw, smr] = await Promise.all([newCourse('1º DAW'), newCourse('1º SMR')]);
    const p1 = await newUser('teacher');
    await newSubject('BD', [daw._id], [p1._id]);
    await newSubject('SO', [smr._id], [p1._id]);
    const ana = await newUser('student');
    await enroll(ana._id, daw._id);
    const student = await clientFor(app, ana);

    const res = await student.get(`/subjects?courseId=${daw._id.toString()}`);
    expect(res.status).toBe(200);
    const items = (res.body as PageBody<{ name: string; teacherIds: string[] }>).items;
    expect(items.map((s) => s.name)).toEqual(['BD']);
    expect(items[0]?.teacherIds).toEqual([]);
    // Pedir por profesor no le sirve para saber qué imparte nadie.
    const byTeacher = await student.get(
      `/subjects?courseId=${daw._id.toString()}&teacherId=${p1._id.toString()}`,
    );
    expect((byTeacher.body as PageBody<unknown>).items).toHaveLength(1);
    expect(errorOf(await student.get(`/subjects?courseId=${smr._id.toString()}`)).code).toBe(
      'NOT_FOUND',
    );
  });

  it('el alumnado matriculado en asignaturas concretas solo ve esas', async () => {
    const daw = await newCourse('2º DAW');
    const p1 = await newUser('teacher');
    const cliente = await newSubject('Cliente', [daw._id], [p1._id]);
    await newSubject('Servidor', [daw._id], [p1._id]);
    const berta = await newUser('student');
    await Enrollment.create({ studentId: berta._id, courseId: daw._id, subjectIds: [cliente._id] });
    const student = await clientFor(app, berta);

    const res = await student.get(`/subjects?courseId=${daw._id.toString()}`);
    expect((res.body as PageBody<{ name: string }>).items.map((s) => s.name)).toEqual(['Cliente']);
  });

  it('PATCH sustituye cursos y profesorado; el cambio de permisos es inmediato', async () => {
    const admin = await asAdmin();
    const [daw, smr] = await Promise.all([newCourse('1º DAW'), newCourse('1º SMR')]);
    const [p1, p2] = await Promise.all([newUser('teacher'), newUser('teacher')]);
    const subject = await newSubject('BD', [daw._id], [p1._id]);
    const path = `/subjects/${subject._id.toString()}`;

    const res = await admin.patch(path, {
      name: 'Bases de Datos',
      courseIds: [smr._id.toString()],
      teacherIds: [p2._id.toString()],
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      name: 'Bases de Datos',
      courseIds: [smr._id.toString()],
      teacherIds: [p2._id.toString()],
    });
    expect(await loadActorData({ id: p1._id, role: 'teacher' })).toMatchObject({ subjects: [] });

    const invalid = await admin.patch(path, { courseIds: [missingId] });
    expect(errorOf(invalid).code).toBe('INVALID_COURSE');
    const badTeacher = await admin.patch(path, { teacherIds: [missingId] });
    expect(errorOf(badTeacher).code).toBe('INVALID_TEACHER');
    const missing = await admin.patch(`/subjects/${missingId}`, { name: 'X' });
    expect(missing.status).toBe(404);
    expect(errorOf(missing).code).toBe('SUBJECT_NOT_FOUND');

    const teacher = await clientFor(app, p2);
    expect((await teacher.patch(path, { name: 'X' })).status).toBe(403);
    expect((await teacher.post('/subjects', { name: 'X', academicYear: YEAR })).status).toBe(403);
  });
});

describe('/teachers', () => {
  const body = {
    name: 'Profe Inventada',
    email: 'Profe.Inventada@edu.gva.es',
    locale: 'ca-valencia',
  };

  it('la administración da de alta un profesor y se le envía la invitación', async () => {
    const admin = await asAdmin();
    const res = await admin.post('/teachers', body);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      teacher: {
        id: expect.any(String) as string,
        name: 'Profe Inventada',
        email: 'profe.inventada@edu.gva.es',
        status: 'invited',
        locale: 'ca-valencia',
        headOfStudies: false,
        legacyManager: false,
      },
      invitation: { sent: true, expiresAt: expect.any(String) as string },
    });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.to).toBe('profe.inventada@edu.gva.es');
    expect(await Invitation.countDocuments()).toBe(1);

    const list = await admin.get('/teachers');
    expect((list.body as PageBody<{ email: string }>).items.map((t) => t.email)).toEqual([
      'profe.inventada@edu.gva.es',
    ]);
  });

  it('si el correo falla, devuelve el enlace para entregarlo por otra vía', async () => {
    const failing: Mailer = { send: () => Promise.reject(new Error('SMTP caído')) };
    const { app: failingApp } = buildApi({ mailer: failing });
    const admin = await clientFor(failingApp, await newUser('admin'));
    const res = await admin.post('/teachers', body);
    expect(res.status).toBe(201);
    const invitation = (res.body as { invitation: { sent: boolean; link: string } }).invitation;
    expect(invitation.sent).toBe(false);
    expect(invitation.link).toMatch(/^https:\/\/calendario\.example\.test\/activar#/);
  });

  it('correo ya registrado → 409 EMAIL_IN_USE', async () => {
    const admin = await asAdmin();
    expect((await admin.post('/teachers', body)).status).toBe(201);
    const res = await admin.post('/teachers', { ...body, email: 'profe.inventada@edu.gva.es' });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('EMAIL_IN_USE');
  });

  it('correo de alumno u otro dominio → 400', async () => {
    const admin = await asAdmin();
    for (const email of ['alguien@alu.edu.gva.es', 'alguien@gmail.com']) {
      expect((await admin.post('/teachers', { ...body, email })).status).toBe(400);
    }
    expect(await User.countDocuments({ role: 'teacher' })).toBe(0);
  });

  it('con el límite diario agotado → 429 y no deja la cuenta a medias', async () => {
    const adminUser = await newUser('admin');
    const admin = await clientFor(app, adminUser);
    await RateLimit.create({
      key: invitationLimitKey(adminUser._id),
      count: RATE_LIMITS.invitationsPerTeacher.limit,
      resetAt: new Date(Date.now() + 60_000),
    });
    const res = await admin.post('/teachers', body);
    expect(res.status).toBe(429);
    expect(res.headers['retry-after']).toBeDefined();
    expect(await User.countDocuments({ role: 'teacher' })).toBe(0);
  });

  it('solo la administración lista y da de alta profesorado', async () => {
    for (const role of ['teacher', 'student'] as const) {
      const client = await clientFor(app, await newUser(role));
      expect((await client.get('/teachers')).status).toBe(403);
      expect((await client.post('/teachers', body)).status).toBe(403);
    }
  });
});

describe('actor de la petición', () => {
  it('se calcula una vez por petición y exige sesión', async () => {
    const admin = await newUser('admin');
    const req = { auth: { user: { id: admin._id, role: 'admin' } } } as never;
    const first = await getActor(req);
    expect(await getActor(req)).toBe(first);
    await expect(getActor({} as never)).rejects.toBeInstanceOf(AppError);
  });

  it('un delegado que ya no está matriculado no conserva el papel', async () => {
    const student = await newUser('student');
    await newCourse('1º DAW', { delegateId: student._id });
    const data = await loadActorData({ id: student._id, role: 'student' });
    expect(data.courses).toHaveLength(1);
    expect(data.enrollments).toEqual([]);
  });

  it('la administración no pertenece a ningún curso', async () => {
    const admin = await newUser('admin');
    expect(await loadActorData({ id: admin._id, role: 'admin' })).toEqual({
      enrollments: [],
      subjects: [],
      courses: [],
    });
  });
});
