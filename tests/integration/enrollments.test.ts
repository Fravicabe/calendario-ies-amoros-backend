import { trusted } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadActorData } from '../../src/authz/index.js';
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
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const { app, mailer } = buildApi();
const PASSWORD = 'frase inventada para activar la cuenta';

interface Result {
  email: string;
  status: string;
  reason?: string;
  studentId?: string;
  invitation?: { sent: boolean; expiresAt: string; link?: string };
}
interface Admission {
  results: Result[];
  summary: { invited: number; enrolled: number; alreadyEnrolled: number; rejected: number };
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Enrollment.syncIndexes(),
    Invitation.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  mailer.sent.length = 0;
});

/** Curso 1º DAW con dos asignaturas; `profe` imparte BD. */
async function setup() {
  const profe = await newUser('teacher', 'Profe BD');
  const course = await newCourse('1º DAW');
  const bd = await newSubject('BD', [course._id], [profe._id]);
  const ipe = await newSubject('IPE', [course._id], []);
  return {
    profe,
    course,
    bd,
    ipe,
    client: await clientFor(app, profe),
    path: `/courses/${course._id.toString()}/students`,
  };
}

const email = (n: number) => `alumno.inventado${String(n)}@alu.edu.gva.es`;

describe('POST /courses/:id/students', () => {
  it('un profesor pega 30 correos y los 30 reciben invitación', async () => {
    const { client, path, course, bd, ipe } = await setup();
    const emails = Array.from({ length: 30 }, (_, i) => email(i));
    const res = await client.post(path, { emails, locale: 'ca-valencia' });
    expect(res.status).toBe(200);
    const body = res.body as Admission;
    expect(body.summary).toEqual({ invited: 30, enrolled: 0, alreadyEnrolled: 0, rejected: 0 });
    expect(body.results.map((r) => r.email)).toEqual(emails);
    expect(body.results.every((r) => r.invitation?.sent === true && !r.invitation.link)).toBe(true);
    expect(mailer.sent).toHaveLength(30);
    expect(mailer.sent[0]?.subject).toContain('Activa el teu compte');

    // Sin indicar asignaturas, cursa todas las del curso.
    const enrollment = await Enrollment.findOne({ courseId: course._id });
    expect(enrollment?.subjectIds.map(String).sort()).toEqual(
      [bd._id.toString(), ipe._id.toString()].sort(),
    );
    const student = await User.findOne({ email: email(0) });
    expect(student).toMatchObject({ role: 'student', status: 'invited', name: 'Alumno Inventado' });
  });

  it('informa de cada correo: rechazados, repetidos, existentes y ya matriculados', async () => {
    const { client, path, course } = await setup();
    const other = await newCourse('1º SMR');
    const active = await newUser('student', 'Activa');
    await enroll(active._id, other._id);
    const already = await newUser('student', 'Ya Está');
    await enroll(already._id, course._id);
    const disabled = await newUser('student', 'Desactivada');
    await User.updateOne({ _id: disabled._id }, { status: 'disabled' });

    const res = await client.post(path, {
      emails: [
        ` ${email(1).toUpperCase()} `,
        'alguien@gmail.com',
        email(1),
        active.email,
        already.email,
        disabled.email,
        'profe@edu.gva.es',
        '',
      ],
    });
    expect(res.status).toBe(200);
    const body = res.body as Admission;
    expect(body.results.map((r) => [r.status, r.reason])).toEqual([
      ['invited', undefined],
      ['rejected', 'INVALID_EMAIL'],
      ['rejected', 'DUPLICATE'],
      ['enrolled', undefined],
      ['already_enrolled', undefined],
      ['invited', undefined],
      ['rejected', 'INVALID_EMAIL'],
      ['rejected', 'INVALID_EMAIL'],
    ]);
    expect(body.results[0]?.email).toBe(email(1));
    expect(body.summary).toEqual({ invited: 2, enrolled: 1, alreadyEnrolled: 1, rejected: 4 });
    // Solo se envía la invitación a la cuenta nueva y a la retirada, que se reabre.
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([email(1), disabled.email].sort());
    expect((await User.findById(disabled._id).lean())?.status).toBe('invited');
    expect(await Enrollment.countDocuments({ studentId: active._id })).toBe(2);
    expect(await User.countDocuments({ email: 'alguien@gmail.com' })).toBe(0);
  });

  it('asigna solo las asignaturas indicadas, que deben ser del curso', async () => {
    const { client, path, bd } = await setup();
    const res = await client.post(path, { emails: [email(1)], subjectIds: [bd._id.toString()] });
    expect(res.status).toBe(200);
    const enrollment = await Enrollment.findOne();
    expect(enrollment?.subjectIds.map(String)).toEqual([bd._id.toString()]);

    const otherCourse = await newCourse('2º DAW');
    const foreign = await newSubject('SO', [otherCourse._id], []);
    const bad = await client.post(path, {
      emails: [email(2)],
      subjectIds: [foreign._id.toString()],
    });
    expect(bad.status).toBe(400);
    expect(errorOf(bad).code).toBe('INVALID_SUBJECT');
    expect(await User.countDocuments({ email: email(2) })).toBe(0);
  });

  it('si el correo falla, devuelve el enlace de cada alumno', async () => {
    const failing: Mailer = { send: () => Promise.reject(new Error('SMTP caído')) };
    const { app: failingApp } = buildApi({ mailer: failing });
    const { profe, path } = await setup();
    const client = await clientFor(failingApp, profe);
    const res = await client.post(path, { emails: [email(1)] });
    const invitation = (res.body as Admission).results[0]?.invitation;
    expect(invitation?.sent).toBe(false);
    expect(invitation?.link).toMatch(/\/activar#/);
  });

  it('con el límite diario agotado, rechaza las cuentas nuevas sin dejarlas a medias', async () => {
    const { profe, client, path } = await setup();
    await RateLimit.create({
      key: invitationLimitKey(profe._id),
      count: RATE_LIMITS.invitationsPerTeacher.limit,
      resetAt: new Date(Date.now() + 60_000),
    });
    const res = await client.post(path, { emails: [email(1)] });
    expect(res.status).toBe(200);
    expect((res.body as Admission).results[0]).toMatchObject({
      status: 'rejected',
      reason: 'TOO_MANY_INVITATIONS',
    });
    expect(await User.countDocuments({ email: email(1) })).toBe(0);
    expect(await Enrollment.countDocuments()).toBe(0);
  });

  it('con el límite agotado, una cuenta retirada sigue retirada y sin matrícula', async () => {
    const { profe, client, path } = await setup();
    const retired = await newUser('admin', 'Administración retirada');
    await User.updateOne(
      { _id: retired._id },
      { status: 'disabled', email: email(7), name: 'Nombre De Antes' },
    );
    await RateLimit.create({
      key: invitationLimitKey(profe._id),
      count: RATE_LIMITS.invitationsPerTeacher.limit,
      resetAt: new Date(Date.now() + 60_000),
    });
    const res = await client.post(path, { emails: [email(7)] });
    expect((res.body as Admission).results[0]).toMatchObject({
      status: 'rejected',
      reason: 'TOO_MANY_INVITATIONS',
    });
    const after = await User.findById(retired._id).lean();
    expect(after).toMatchObject({ role: 'admin', status: 'disabled', name: 'Nombre De Antes' });
    expect(await Enrollment.countDocuments()).toBe(0);
  });

  it('la administración también admite alumnos, aunque no haya profesorado', async () => {
    const course = await newCourse('Curso de pruebas');
    const admin = await clientFor(app, await newUser('admin'));
    const path = `/courses/${course._id.toString()}/students`;
    const res = await admin.post(path, { emails: [email(1)], locale: 'es' });
    expect(res.status).toBe(200);
    expect(await Enrollment.countDocuments({ courseId: course._id })).toBe(1);
    expect((await admin.get(path)).status).toBe(200);
  });

  it('solo el profesorado del curso, su tutor y la administración; al resto, 404', async () => {
    const { course, path, client } = await setup();
    const student = await newUser('student');
    await enroll(student._id, course._id);
    for (const user of [student, await newUser('teacher')]) {
      const other = await clientFor(app, user);
      expect((await other.post(path, { emails: [email(1)] })).status).toBe(404);
    }
    expect((await client.post('/courses/no-es-un-id/students', { emails: [] })).status).toBe(404);
  });

  it('el tutor sin ninguna asignatura en el curso gestiona su alumnado', async () => {
    const course = await newCourse('2º SMR');
    await newSubject('Redes', [course._id], []);
    const tutor = await newUser('teacher', 'Tutora sin asignaturas');
    await Course.updateOne({ _id: course._id }, { tutorId: tutor._id });
    const client = await clientFor(app, tutor);
    const path = `/courses/${course._id.toString()}/students`;

    const admitted = await client.post(path, { emails: [email(1)], locale: 'es' });
    expect(admitted.status).toBe(200);
    const studentId = String((admitted.body as Admission).results[0]?.studentId);
    expect((await client.get(path)).status).toBe(200);

    const resend = await client.post(`/invitations/${studentId}/resend`, { deliver: 'link' });
    expect(resend.status).toBe(200);
    const renamed = await client.patch(`${path}/${studentId}`, { name: 'Ana García' });
    expect(renamed.status).toBe(200);
    expect((await client.delete(`${path}/${studentId}`)).status).toBe(204);
    expect(await Enrollment.countDocuments({ courseId: course._id })).toBe(0);

    // Al dejar la tutoría deja de poder, en la petición siguiente.
    await Course.updateOne({ _id: course._id }, { $unset: { tutorId: 1 } });
    expect((await client.post(path, { emails: [email(2)] })).status).toBe(404);
  });

  it('curso archivado → 409 COURSE_ARCHIVED', async () => {
    const { client, path, course } = await setup();
    await Course.updateOne({ _id: course._id }, { archived: true });
    const res = await client.post(path, { emails: [email(1)] });
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('COURSE_ARCHIVED');
  });
});

describe('GET y DELETE /courses/:id/students', () => {
  it('el profesorado y el tutor ven el alumnado; el alumnado no', async () => {
    const { client, path, course } = await setup();
    await client.post(path, { emails: [email(1), email(2)] });
    const res = await client.get(path);
    expect(res.status).toBe(200);
    const items = (res.body as { items: { email: string; status: string }[] }).items;
    // Las invitaciones se envían en paralelo: el orden de alta no está garantizado.
    expect(items.map((s) => [s.email, s.status]).sort()).toEqual([
      [email(1), 'invited'],
      [email(2), 'invited'],
    ]);

    const tutor = await newUser('teacher');
    await Course.updateOne({ _id: course._id }, { tutorId: tutor._id });
    expect((await (await clientFor(app, tutor)).get(path)).status).toBe(200);
    const student = await User.findOneAndUpdate(
      { email: email(1) },
      { status: 'active', passwordHash: 'x' },
      { returnDocument: 'after' },
    );
    if (!student) throw new Error('Falta el alumno');
    expect((await (await clientFor(app, student)).get(path)).status).toBe(404);
  });

  it('retirar a un alumno le quita el acceso y el puesto de delegado al instante', async () => {
    const { client, path, course } = await setup();
    const student = await newUser('student');
    await enroll(student._id, course._id);
    await Course.updateOne({ _id: course._id }, { delegateId: student._id });

    const res = await client.delete(`${path}/${student._id.toString()}`);
    expect(res.status).toBe(204);
    expect(await loadActorData({ id: student._id, role: 'student' })).toMatchObject({
      enrollments: [],
    });
    expect((await Course.findById(course._id))?.delegateId ?? null).toBeNull();

    const again = await client.delete(`${path}/${student._id.toString()}`);
    expect(again.status).toBe(404);
    expect(errorOf(again).code).toBe('STUDENT_NOT_FOUND');
  });

  it('solo retira el profesorado que imparte en el curso', async () => {
    const { path, course } = await setup();
    const student = await newUser('student');
    await enroll(student._id, course._id);
    const outsider = await clientFor(app, await newUser('teacher'));
    expect((await outsider.delete(`${path}/${student._id.toString()}`)).status).toBe(404);
    expect(await Enrollment.countDocuments()).toBe(1);
  });
});

describe('PATCH /courses/:id/students/:studentId', () => {
  it('el profesorado del curso pone el nombre real; se ve en la lista', async () => {
    const { client, path, course } = await setup();
    const student = await newUser('student', 'Agarcia');
    await enroll(student._id, course._id);
    const res = await client.patch(`${path}/${student._id.toString()}`, {
      name: '  Ana García López ',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: student._id.toString(), name: 'Ana García López' });
    const list = (await client.get(path)).body as { items: { name: string }[] };
    expect(list.items.map((s) => s.name)).toEqual(['Ana García López']);
  });

  it('nombre vacío no vale; fuera del curso o de otro profesor, 404', async () => {
    const { client, path, course } = await setup();
    const student = await newUser('student', 'Agarcia');
    await enroll(student._id, course._id);
    const other = await newUser('student', 'Otro');
    const target = `${path}/${student._id.toString()}`;
    expect((await client.patch(target, { name: '   ' })).status).toBe(400);
    expect((await client.patch(`${path}/${other._id.toString()}`, { name: 'X' })).status).toBe(404);
    const outsider = await clientFor(app, await newUser('teacher'));
    expect((await outsider.patch(target, { name: 'Otro nombre' })).status).toBe(404);
    const alumno = await clientFor(app, student);
    expect((await alumno.patch(target, { name: 'Me lo cambio' })).status).not.toBe(200);
    expect((await User.findById(student._id).lean())?.name).toBe('Agarcia');
  });
});

describe('POST /invitations/:id/resend', () => {
  async function invitedStudent() {
    const ctx = await setup();
    const res = await ctx.client.post(ctx.path, { emails: [email(1)] });
    const studentId = String((res.body as Admission).results[0]?.studentId);
    return { ...ctx, studentId };
  }

  const tokenOf = (link: string | undefined) => String(link).split('#')[1];

  it('devuelve un enlace nuevo sin enviar correo y el anterior deja de valer', async () => {
    const { client, studentId } = await invitedStudent();
    const firstLink = /https:\/\/\S+/.exec(mailer.sent[0]?.text ?? '')?.[0];
    mailer.sent.length = 0;

    const res = await client.post(`/invitations/${studentId}/resend`, { deliver: 'link' });
    expect(res.status).toBe(200);
    const info = res.body as { sent: boolean; link: string };
    expect(info.sent).toBe(false);
    expect(mailer.sent).toHaveLength(0);
    expect(await Invitation.countDocuments({ expiresAt: trusted({ $gt: new Date() }) })).toBe(1);

    const anonymous = await clientFor(app);
    const old = await anonymous.post('/auth/activate', {
      token: tokenOf(firstLink),
      password: PASSWORD,
    });
    expect(old.status).toBe(400);
    expect(errorOf(old).code).toBe('INVALID_INVITATION');
    const activated = await anonymous.post('/auth/activate', {
      token: tokenOf(info.link),
      password: PASSWORD,
    });
    expect(activated.status).toBe(200);
  });

  it('reenvía por correo; si la cuenta ya está activa → 409 NOT_INVITED', async () => {
    const { client, studentId } = await invitedStudent();
    mailer.sent.length = 0;
    const res = await client.post(`/invitations/${studentId}/resend`, {});
    expect(res.status).toBe(200);
    expect((res.body as { sent: boolean; link?: string }).link).toBeUndefined();
    expect(mailer.sent).toHaveLength(1);

    await User.updateOne({ _id: studentId }, { status: 'active', passwordHash: 'x' });
    const again = await client.post(`/invitations/${studentId}/resend`, {});
    expect(again.status).toBe(409);
    expect(errorOf(again).code).toBe('NOT_INVITED');
  });

  it('al profesorado de otros cursos, o para un profesor, responde 404', async () => {
    const { studentId, client } = await invitedStudent();
    const outsider = await clientFor(app, await newUser('teacher'));
    expect((await outsider.post(`/invitations/${studentId}/resend`, {})).status).toBe(404);

    const invitedTeacher = await User.create({
      name: 'Profe Invitado',
      email: 'profe.invitado@edu.gva.es',
      role: 'teacher',
      status: 'invited',
    });
    const path = `/invitations/${invitedTeacher._id.toString()}/resend`;
    expect((await client.post(path, {})).status).toBe(404);
    // La administración sí puede reenviar la de un profesor.
    const admin = await clientFor(app, await newUser('admin'));
    expect((await admin.post(path, {})).status).toBe(200);
    expect((await admin.post('/invitations/665f1c2a9b1e8a0012345678/resend', {})).status).toBe(404);
  });
});
