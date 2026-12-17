import { trusted } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, newCourse, newSubject, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Ceder la administración: invitar a otra persona y retirar cuentas. Solo datos inventados.
const { app, mailer } = buildApi();

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Invitation.syncIndexes(),
    RateLimit.syncIndexes(),
    Enrollment.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  mailer.sent.length = 0;
});

/** Administración provisional con correo de alumnado, como la que crea /configurar. */
function studentAdmin() {
  return User.create({
    name: 'Alumno que mantiene la app',
    email: 'alumno.mantiene@alu.edu.gva.es',
    role: 'admin',
    status: 'active',
    passwordHash: '$argon2id$inventado',
  });
}

const jefatura = {
  name: 'Jefatura Inventada',
  email: 'jefatura.inventada@edu.gva.es',
  locale: 'es',
};

describe('cuentas de administración', () => {
  it('solo la administración las ve y las gestiona', async () => {
    const teacher = await clientFor(app, await newUser('teacher'));
    expect((await teacher.get('/admins')).status).toBe(403);
    expect((await teacher.post('/admins', jefatura)).status).toBe(403);
    const target = await newUser('admin');
    expect((await teacher.delete(`/admins/${target._id.toString()}`)).status).toBe(403);
  });

  it('invita a jefatura con correo @edu.gva.es, nunca con uno de alumnado', async () => {
    const me = await studentAdmin();
    const client = await clientFor(app, me);

    const student = await client.post('/admins', { ...jefatura, email: 'otro@alu.edu.gva.es' });
    expect(student.status).toBe(400);

    const res = await client.post('/admins', jefatura);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      admin: { name: jefatura.name, email: jefatura.email, status: 'invited' },
      invitation: { sent: true },
    });
    expect(mailer.sent.map((m) => m.to)).toEqual([jefatura.email]);

    const list = (await client.get('/admins')).body as { items: { email: string }[] };
    expect(list.items.map((a) => a.email)).toEqual([me.email, jefatura.email]);
    expect((await client.post('/admins', jefatura)).status).toBe(409);
  });

  it('no deja retirar la última cuenta activa', async () => {
    const me = await studentAdmin();
    const client = await clientFor(app, me);
    // Una invitación pendiente no cuenta: aún no puede entrar.
    await client.post('/admins', jefatura);

    const res = await client.delete(`/admins/${me._id.toString()}`);
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('LAST_ADMIN');
    expect((await User.findById(me._id).lean())?.status).toBe('active');
  });

  it('cede la administración: retira la propia cuenta cuando jefatura ya está activa', async () => {
    const me = await studentAdmin();
    await newUser('admin', 'Jefatura activa');
    const client = await clientFor(app, me);

    expect((await client.delete(`/admins/${me._id.toString()}`)).status).toBe(204);
    expect((await User.findById(me._id).lean())?.status).toBe('disabled');
    expect(await Session.countDocuments({ userId: me._id })).toBe(0);
    // La sesión ya no vale.
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('retirar una invitación sin aceptar borra la cuenta y libera el correo', async () => {
    const client = await clientFor(app, await studentAdmin());
    const { admin } = (await client.post('/admins', jefatura)).body as { admin: { id: string } };

    expect((await client.delete(`/admins/${admin.id}`)).status).toBe(204);
    expect(await User.exists({ email: jefatura.email })).toBeNull();
    expect(await Invitation.countDocuments()).toBe(0);
    expect((await client.post('/admins', jefatura)).status).toBe(201);
  });

  it('no retira profesorado ni alumnado por esta ruta', async () => {
    const client = await clientFor(app, await studentAdmin());
    const teacher = await newUser('teacher');
    expect((await client.delete(`/admins/${teacher._id.toString()}`)).status).toBe(404);
    expect((await User.findById(teacher._id).lean())?.status).toBe('active');
  });
});

describe('volver a usar el correo de una cuenta retirada', () => {
  const PASSWORD = 'frase inventada para volver a entrar';
  const tokenOf = (text: string | undefined) => String(/#(\S+)/.exec(text ?? '')?.[1]);

  /** El alumno cede la administración a jefatura y su cuenta queda retirada. */
  async function retiredStudentAdmin() {
    const me = await studentAdmin();
    await User.updateOne(
      { _id: me._id },
      { $set: { icalTokenHash: 'hash-inventado', status: 'active' } },
    );
    const jefaturaUser = await newUser('admin', 'Jefatura activa');
    const client = await clientFor(app, me);
    // Un enlace de invitación antiguo, aún sin caducar, no debe volver a servir.
    await Invitation.create({
      tokenHash: 'antiguo',
      userId: me._id,
      createdBy: jefaturaUser._id,
      expiresAt: new Date(Date.now() + 60 * 60_000),
    });
    expect((await client.delete(`/admins/${me._id.toString()}`)).status).toBe(204);
    return { me, jefaturaUser };
  }

  it('el alumno que cedió la administración vuelve a su curso como alumno', async () => {
    const { me } = await retiredStudentAdmin();
    const profe = await newUser('teacher', 'Profe inventado');
    const course = await newCourse('1º DAW');
    await newSubject('BD', [course._id], [profe._id]);
    const teacher = await clientFor(app, profe);

    const res = await teacher.post(`/courses/${course._id.toString()}/students`, {
      emails: [me.email],
    });
    expect(res.status).toBe(200);
    const body = res.body as { results: { status: string; studentId?: string }[] };
    expect(body.results[0]).toMatchObject({ status: 'invited', studentId: me._id.toString() });

    // Misma cuenta (conserva su autoría y su nombre), sin nada de lo que tenía antes.
    const reopened = await User.findById(me._id)
      .select('+passwordHash +icalTokenHash +totp')
      .lean();
    expect(reopened).toMatchObject({ role: 'student', status: 'invited', name: me.name });
    expect(reopened?.passwordHash).toBeUndefined();
    expect(reopened?.icalTokenHash).toBeUndefined();
    expect(await Enrollment.countDocuments({ studentId: me._id, courseId: course._id })).toBe(1);
    expect(
      await Invitation.countDocuments({
        tokenHash: 'antiguo',
        expiresAt: trusted({ $gt: new Date() }),
      }),
    ).toBe(0);

    // Activa la cuenta con la nueva invitación y entra como alumno.
    expect(mailer.sent.map((m) => m.to)).toEqual([me.email]);
    const anonymous = await clientFor(app);
    const activated = await anonymous.post('/auth/activate', {
      token: tokenOf(mailer.sent[0]?.text),
      password: PASSWORD,
    });
    expect(activated.status).toBe(200);
    expect(activated.body).toMatchObject({ user: { role: 'student', email: me.email } });
  });

  it('una cuenta retirada de @edu.gva.es se puede invitar otra vez como administración o profesorado', async () => {
    const me = await studentAdmin();
    const client = await clientFor(app, me);
    const retired = await newUser('admin', 'Jefatura que se fue');
    expect((await client.delete(`/admins/${retired._id.toString()}`)).status).toBe(204);

    const again = await client.post('/admins', {
      name: 'Jefatura que vuelve',
      email: retired.email,
      locale: 'es',
    });
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({
      admin: { id: retired._id.toString(), name: 'Jefatura que vuelve', status: 'invited' },
      invitation: { sent: true },
    });
    // Una cuenta invitada (no retirada) sigue ocupando el correo.
    const dup = await client.post('/admins', { ...jefatura, email: retired.email });
    expect(errorOf(dup).code).toBe('EMAIL_IN_USE');

    // Y si se retira de nuevo (era invitación) el correo queda libre para profesorado.
    expect((await client.delete(`/admins/${retired._id.toString()}`)).status).toBe(204);
    const asTeacher = await client.post('/teachers', {
      name: 'Profe que vuelve',
      email: retired.email,
      locale: 'es',
    });
    expect(asTeacher.status).toBe(201);
  });

  it('un profesor retirado vuelve como administración y pierde la jefatura que tenía', async () => {
    const me = await studentAdmin();
    const client = await clientFor(app, me);
    const teacher = await newUser('teacher', 'Profe con jefatura');
    await User.updateOne(
      { _id: teacher._id },
      { $set: { status: 'disabled', headOfStudies: { grantedBy: me._id, grantedAt: new Date() } } },
    );
    const res = await client.post('/admins', { ...jefatura, email: teacher.email });
    expect(res.status).toBe(201);
    const after = await User.findById(teacher._id).lean();
    expect(after).toMatchObject({ role: 'admin', status: 'invited' });
    expect(after?.headOfStudies).toBeUndefined();
  });
});
