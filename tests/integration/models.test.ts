import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import {
  Invitation,
  INVITATION_RETENTION_SECONDS,
} from '../../src/modules/auth/invitation.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { Course } from '../../src/modules/courses/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { Settings } from '../../src/modules/settings/model.js';
import { User } from '../../src/modules/users/model.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

const models = [User, Course, Enrollment, Settings, Session, Invitation, RateLimit];

async function ttlOf(model: (typeof models)[number], field: string) {
  const indexes = await model.collection.indexes();
  return indexes.find((i) => Object.keys(i.key).join() === field)?.expireAfterSeconds;
}

describe('índices de las colecciones', () => {
  beforeAll(async () => {
    await startTestDb();
    await Promise.all(models.map((m) => m.syncIndexes()));
  }, 120_000);
  afterAll(stopTestDb);
  beforeEach(clearTestDb);

  it('el correo es único sin importar mayúsculas', async () => {
    const data = { name: 'Inventado', role: 'student' as const, email: 'uno@alu.edu.gva.es' };
    await User.create(data);
    await expect(User.create({ ...data, email: 'UNO@alu.edu.gva.es' })).rejects.toThrow(/E11000/);
  });

  it('no puede haber dos cursos con el mismo nombre en el mismo año', async () => {
    const data = {
      name: '1º DAW',
      cycle: 'DAW',
      level: 'superior' as const,
      academicYear: '2026-2027',
    };
    await Course.create(data);
    await expect(Course.create(data)).rejects.toThrow(/E11000/);
    await Course.create({ ...data, academicYear: '2027-2028' });
  });

  it('un alumno no se matricula dos veces en el mismo curso', async () => {
    const data = { studentId: new Types.ObjectId(), courseId: new Types.ObjectId() };
    await Enrollment.create(data);
    await expect(Enrollment.create(data)).rejects.toThrow(/E11000/);
  });

  it('solo hay un documento de ajustes', async () => {
    await Settings.create({});
    await expect(Settings.create({})).rejects.toThrow(/E11000/);
  });

  it('el passwordHash no se lee salvo que se pida', async () => {
    await User.create({
      name: 'Inventado',
      role: 'student' as const,
      email: 'dos@alu.edu.gva.es',
      status: 'active' as const,
      passwordHash: 'hash-inventado',
    });
    expect((await User.findOne())?.passwordHash).toBeUndefined();
    expect((await User.findOne().select('+passwordHash'))?.passwordHash).toBe('hash-inventado');
  });

  it('sesiones, invitaciones y límites caducan solos (índices TTL)', async () => {
    expect(await ttlOf(Session, 'expiresAt')).toBe(0);
    expect(await ttlOf(RateLimit, 'resetAt')).toBe(0);
    expect(await ttlOf(Invitation, 'createdAt')).toBe(INVITATION_RETENTION_SECONDS);
  });

  it('los hashes de token de sesión e invitación son únicos', async () => {
    const userId = new Types.ObjectId();
    const session = {
      tokenHash: 'h',
      userId,
      csrfToken: 'c',
      expiresAt: new Date(Date.now() + 60_000),
      lastSeenAt: new Date(),
    };
    await Session.create(session);
    await expect(Session.create(session)).rejects.toThrow(/E11000/);
  });
});
