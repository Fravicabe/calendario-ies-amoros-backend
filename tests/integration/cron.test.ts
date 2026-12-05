import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { MailMessage, Mailer } from '../../src/lib/mailer.js';
import { RATE_LIMITS } from '../../src/lib/rate-limit.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { invitationLimitKey } from '../../src/modules/auth/invitation.service.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { User } from '../../src/modules/users/model.js';
import {
  buildApi,
  clientFor,
  CRON_SECRET,
  errorOf,
  newCourse,
  newSubject,
  newUser,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
/** Correo que se puede estropear y arreglar entre una ejecución y la siguiente. */
class SwitchMailer implements Mailer {
  down = false;
  readonly sent: MailMessage[] = [];
  send(message: MailMessage): Promise<void> {
    if (this.down) return Promise.reject(new Error('SMTP caído'));
    this.sent.push(message);
    return Promise.resolve();
  }
}
const mailer = new SwitchMailer();
const { app } = buildApi({ mailer });
const PASSWORD = 'frase inventada para activar la cuenta';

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
  mailer.down = false;
  mailer.sent.length = 0;
});

const email = (n: number) => `alumno.inventado${String(n)}@alu.edu.gva.es`;
const cron = (path: string) =>
  request(app).get(`/api/v1/cron/${path}`).set('Authorization', `Bearer ${CRON_SECRET}`);
const tokenOf = (link: string) => link.split('#')[1] ?? '';

interface Report {
  candidates: number;
  sent: number;
  failed: number;
  aborted: boolean;
}

/** Un profesor que invita a `emails` con el correo caído: todas las invitaciones fallan. */
async function inviteWithMailDown(emails: string[]) {
  const profe = await newUser('teacher', 'Profe');
  const course = await newCourse('1º DAW');
  await newSubject('BD', [course._id], [profe._id]);
  const client = await clientFor(app, profe);
  mailer.down = true;
  const res = await client.post(`/courses/${course._id.toString()}/students`, { emails });
  expect(res.status).toBe(200);
  mailer.down = false;
  const links = (
    res.body as { results: { invitation?: { sent: boolean; link?: string } }[] }
  ).results.map((r) => r.invitation?.link ?? '');
  return { profe, links };
}

describe('GET /cron/invitations: autenticación', () => {
  it('sin el secreto de Vercel Cron, 401', async () => {
    for (const header of [
      undefined,
      '',
      'Bearer',
      'Bearer otro',
      `Basic ${CRON_SECRET}`,
      CRON_SECRET,
    ]) {
      const req = request(app).get('/api/v1/cron/invitations');
      const res = await (header === undefined ? req : req.set('Authorization', header));
      expect(res.status, String(header)).toBe(401);
      expect(errorOf(res).code).toBe('UNAUTHENTICATED');
    }
  });

  it('una sesión de usuario, aunque sea de administración, tampoco vale', async () => {
    const admin = await clientFor(app, await newUser('admin'));
    expect((await admin.get('/cron/invitations')).status).toBe(401);
  });
});

describe('GET /cron/invitations: reintento de correos fallidos', () => {
  it('envía una invitación nueva a quien no recibió el correo', async () => {
    const { links } = await inviteWithMailDown([email(1), email(2)]);
    expect(mailer.sent).toHaveLength(0);

    const res = await cron('invitations');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ candidates: 2, sent: 2, failed: 0, aborted: false });
    expect(mailer.sent.map((m) => m.to).sort()).toEqual([email(1), email(2)]);

    // El enlace que el profesor ya hubiera dado a mano sigue valiendo...
    const old = await request(app)
      .post('/api/v1/auth/activate')
      .set('Origin', 'https://calendario.example.test')
      .send({ token: tokenOf(links[0] ?? ''), password: PASSWORD });
    expect(old.status, JSON.stringify(old.body)).toBe(200);
    // ...y el del correo nuevo ya no sirve una vez activada la cuenta.
    const fresh = mailer.sent.find((m) => m.to === email(1));
    const link = /https:\/\/\S+#\S+/.exec(fresh?.text ?? '')?.[0] ?? '';
    const again = await request(app)
      .post('/api/v1/auth/activate')
      .set('Origin', 'https://calendario.example.test')
      .send({ token: tokenOf(link), password: PASSWORD });
    expect(again.status).toBe(400);
    expect(errorOf(again).code).toBe('INVALID_INVITATION');
  });

  it('no repite: la segunda ejecución no envía nada más', async () => {
    await inviteWithMailDown([email(1)]);
    expect((await cron('invitations')).body).toMatchObject({ candidates: 1, sent: 1 });
    expect((await cron('invitations')).body).toEqual({
      candidates: 0,
      sent: 0,
      failed: 0,
      aborted: false,
    });
    expect(mailer.sent).toHaveLength(1);
  });

  it('no gasta el cupo diario del profesor', async () => {
    const { profe } = await inviteWithMailDown([email(1)]);
    const before = await RateLimit.findOne({ key: invitationLimitKey(profe._id) });
    await cron('invitations');
    const after = await RateLimit.findOne({ key: invitationLimitKey(profe._id) });
    expect(after?.count).toBe(before?.count);
    expect(after?.count).toBeLessThan(RATE_LIMITS.invitationsPerTeacher.limit);
  });

  it('deja de insistir tras 3 fallos seguidos', async () => {
    await inviteWithMailDown([email(1)]);
    mailer.down = true;
    expect((await cron('invitations')).body).toMatchObject({ candidates: 1, failed: 1 });
    expect((await cron('invitations')).body).toMatchObject({ candidates: 1, failed: 1 });
    // Ya van 3 fallos (el del alta y los dos reintentos): no hay más candidatas.
    expect((await cron('invitations')).body).toMatchObject({ candidates: 0 });
    expect(await Invitation.countDocuments()).toBe(3);
  });

  it('si el servidor de correo está caído, corta tras 3 fallos seguidos', async () => {
    await inviteWithMailDown([email(1), email(2), email(3), email(4), email(5)]);
    mailer.down = true;
    const report = (await cron('invitations')).body as Report;
    expect(report).toEqual({ candidates: 5, sent: 0, failed: 3, aborted: true });
    // El resto queda para el día siguiente, ya con el correo arreglado.
    mailer.down = false;
    expect((await cron('invitations')).body).toMatchObject({ sent: 5 });
  });

  it('ignora lo que no estaba pendiente de enviar', async () => {
    const profe = await newUser('teacher');
    const course = await newCourse('1º DAW');
    await newSubject('BD', [course._id], [profe._id]);
    const client = await clientFor(app, profe);
    const path = `/courses/${course._id.toString()}/students`;

    // Enviada bien, entregada a mano (sin correo), caducada y de cuenta ya activada.
    await client.post(path, { emails: [email(1)] });
    const manual = await newUser('student');
    await User.updateOne({ _id: manual._id }, { $set: { status: 'invited' } });
    const admin = await clientFor(app, await newUser('admin'));
    const resend = await admin.post(`/invitations/${manual._id.toString()}/resend`, {
      deliver: 'link',
    });
    expect(resend.status).toBe(200);
    mailer.down = true;
    await client.post(path, { emails: [email(2), email(3)] });
    mailer.down = false;
    const expired = await User.findOne({ email: email(2) });
    await Invitation.updateOne(
      { userId: expired?._id ?? new Types.ObjectId() },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    await User.updateOne({ email: email(3) }, { $set: { status: 'active' } });
    mailer.sent.length = 0;

    // La cuenta que ya se activó cuenta como candidata (su invitación falló), pero no se envía nada.
    expect((await cron('invitations')).body).toEqual({
      candidates: 1,
      sent: 0,
      failed: 0,
      aborted: false,
    });
    expect(mailer.sent).toHaveLength(0);
    expect((await cron('invitations')).body).toMatchObject({ candidates: 0 });
  });
});
