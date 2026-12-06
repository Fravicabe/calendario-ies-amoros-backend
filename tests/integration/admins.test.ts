import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, newUser } from '../helpers/api.js';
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
