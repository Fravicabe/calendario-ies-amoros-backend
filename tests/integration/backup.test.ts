import { gunzipSync } from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Invitation } from '../../src/modules/auth/invitation.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { BACKUPS_TO_KEEP } from '../../src/modules/backup/service.js';
import { User } from '../../src/modules/users/model.js';
import { MemoryBackupStore } from '../helpers/backup-store.js';
import {
  buildApi,
  clientFor,
  CRON_SECRET,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const store = new MemoryBackupStore();
const { app } = buildApi({ backupStore: store });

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
  store.files.clear();
});

const backup = () =>
  request(app).get('/api/v1/cron/backup').set('Authorization', `Bearer ${CRON_SECRET}`);

interface Report {
  pathname: string;
  bytes: number;
  counts: Record<string, number>;
  deleted: number;
}
interface Dump {
  formatVersion: number;
  createdAt: string;
  collections: Record<string, Record<string, unknown>[]>;
}

const read = (pathname: string): Dump =>
  JSON.parse(gunzipSync(store.files.get(pathname) ?? Buffer.alloc(0)).toString('utf8')) as Dump;

/** Un curso con profesor, alumna, una entrada, un enlace iCal y una invitación pendiente. */
async function seed() {
  const [profe, alumna] = await Promise.all([newUser('teacher', 'Profe'), newUser('student')]);
  const course = await newCourse('1º DAW');
  const subject = await newSubject('BD', [course._id], [profe._id]);
  await enroll(alumna._id, course._id);
  const profeClient = await clientFor(app, profe);
  const entry = await profeClient.post('/entries', {
    type: 'exam',
    title: 'Examen de BD',
    date: '2026-11-10',
    courseId: course.id,
    subjectId: subject.id,
  });
  expect(entry.status).toBe(201);
  const alumnaClient = await clientFor(app, alumna);
  expect((await alumnaClient.post('/ical/token')).status).toBe(201);
  await Invitation.create({
    tokenHash: 'h'.repeat(43),
    userId: alumna._id,
    createdBy: profe._id,
    expiresAt: new Date(Date.now() + 60_000),
  });
  return { profe, alumna };
}

describe('GET /cron/backup', () => {
  it('sin el secreto de Vercel Cron, 401 y no guarda nada', async () => {
    const res = await request(app).get('/api/v1/cron/backup');
    expect(res.status).toBe(401);
    expect(errorOf(res).code).toBe('UNAUTHENTICATED');
    expect(store.files.size).toBe(0);
  });

  it('guarda los datos del centro comprimidos y devuelve solo recuentos', async () => {
    await seed();
    const res = await backup();
    expect(res.status).toBe(200);
    const report = res.body as Report;
    expect(report.pathname).toMatch(/^backups\/calendario-\d{4}-\d{2}-\d{2}\.json\.gz$/);
    expect(report.deleted).toBe(0);
    expect(report.counts).toMatchObject({
      users: 2,
      courses: 1,
      subjects: 1,
      enrollments: 1,
      entries: 1,
    });
    expect(JSON.stringify(res.body)).not.toContain('@edu.gva.es');

    const dump = read(report.pathname);
    expect(dump.formatVersion).toBe(1);
    expect(dump.collections.users?.map((u) => u.name).sort()).toEqual(['Persona student', 'Profe']);
    expect(dump.collections.entries?.[0]).toMatchObject({ title: 'Examen de BD' });
  });

  it('no incluye contraseñas, enlaces iCal, invitaciones ni sesiones', async () => {
    const { alumna } = await seed();
    const stored = await User.findById(alumna._id).select('+icalTokenHash +passwordHash').lean();
    expect(stored?.icalTokenHash).toBeTypeOf('string');

    const { pathname } = (await backup()).body as Report;
    const text = gunzipSync(store.files.get(pathname) ?? Buffer.alloc(0)).toString('utf8');
    expect(text).not.toContain('passwordHash');
    expect(text).not.toContain('icalTokenHash');
    expect(text).not.toContain(stored?.icalTokenHash ?? 'x');
    expect(text).not.toContain('$argon2id');
    expect(text).not.toContain('h'.repeat(43));
    const names = Object.keys(read(pathname).collections);
    expect(names).not.toContain('invitations');
    expect(names).not.toContain('sessions');
  });

  it('repetirla el mismo día sobrescribe la copia', async () => {
    await seed();
    await backup();
    await backup();
    expect(store.files.size).toBe(1);
  });

  it(`conserva solo las ${String(BACKUPS_TO_KEEP)} últimas copias`, async () => {
    await seed();
    for (const day of ['2020-10-04', '2020-10-11', '2020-10-18', '2020-10-25', '2020-11-01']) {
      store.files.set(`backups/calendario-${day}.json.gz`, Buffer.from('x'));
    }
    store.files.set('otro/archivo.txt', Buffer.from('no es una copia'));

    const report = (await backup()).body as Report;
    const backups = [...store.files.keys()].filter((p) => p.startsWith('backups/')).sort();
    expect(backups).toHaveLength(BACKUPS_TO_KEEP);
    expect(backups).toContain(report.pathname);
    expect(backups).not.toContain('backups/calendario-2020-10-04.json.gz');
    expect(report.deleted).toBe(5 + 1 - BACKUPS_TO_KEEP);
    // Lo que no es una copia no se toca.
    expect(store.files.has('otro/archivo.txt')).toBe(true);
  });
});
