import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { deriveActor, can } from '../../src/authz/index.js';
import { Course } from '../../src/modules/courses/model.js';
import { Enrollment } from '../../src/modules/enrollments/model.js';
import { login } from '../../src/modules/auth/login.service.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Settings } from '../../src/modules/settings/model.js';
import { Subject } from '../../src/modules/subjects/model.js';
import { User } from '../../src/modules/users/model.js';
import { SEED_COURSES, SEED_SUBJECTS, SEED_USERS } from '../../src/seed/data.js';
import { seedDatabase } from '../../src/seed/seed.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

const PASSWORD = 'contraseña inventada para el seed';
const PEPPER = 'p'.repeat(32);

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), RateLimit.syncIndexes(), Settings.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

describe('seed (T019)', () => {
  it('carga usuarios, cursos, asignaturas y matrículas', async () => {
    const result = await seedDatabase(PASSWORD);
    expect(result).toEqual({
      users: SEED_USERS.length,
      courses: SEED_COURSES.length,
      subjects: SEED_SUBJECTS.length,
      enrollments: SEED_COURSES.reduce((n, c) => n + c.studentKeys.length, 0),
    });
    expect(await User.countDocuments({ status: 'active' })).toBe(SEED_USERS.length);
    expect(await Course.countDocuments()).toBe(SEED_COURSES.length);
    expect(await Subject.countDocuments()).toBe(SEED_SUBJECTS.length);
    expect(await Enrollment.countDocuments()).toBe(result.enrollments);
    expect(await Settings.countDocuments()).toBe(1);
  });

  it('se puede ejecutar varias veces sin duplicar nada', async () => {
    const first = await seedDatabase(PASSWORD);
    const second = await seedDatabase(PASSWORD);
    expect(second).toEqual(first);
    expect(await User.countDocuments()).toBe(SEED_USERS.length);
    expect(await Course.countDocuments()).toBe(SEED_COURSES.length);
    expect(await Subject.countDocuments()).toBe(SEED_SUBJECTS.length);
    expect(await Enrollment.countDocuments()).toBe(first.enrollments);
    expect(await Settings.countDocuments()).toBe(1);
  });

  it('todas las cuentas entran con la contraseña indicada y solo con ella', async () => {
    await seedDatabase(PASSWORD);
    for (const u of SEED_USERS) {
      await expect(
        login({ email: u.email, password: PASSWORD, ip: '203.0.113.9' }, { pepper: PEPPER }),
      ).resolves.toMatchObject({ user: { email: u.email, role: u.role } });
    }
    await expect(
      login(
        { email: SEED_USERS[0]?.email ?? '', password: 'otra', ip: '203.0.113.9' },
        { pepper: PEPPER },
      ),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('el reparto de papeles da los permisos esperados', async () => {
    await seedDatabase(PASSWORD);
    const [users, courses, subjects, enrollments] = await Promise.all([
      User.find().lean(),
      Course.find().lean(),
      Subject.find().lean(),
      Enrollment.find().lean(),
    ]);
    const emailKey = new Map(SEED_USERS.map((u) => [u.email, u.key]));
    const keyOf = (id: { toString(): string }) =>
      emailKey.get(users.find((u) => u._id.toString() === id.toString())?.email ?? '') ?? '?';
    const daw = courses.find((c) => c.name === '1º DAW');
    const smr = courses.find((c) => c.name === '1º SMR');
    const bd = subjects.find((s) => s.name === 'Bases de Datos');
    if (!daw || !smr || !bd) throw new Error('Faltan datos del seed');

    const actor = (key: string) => {
      const user = users.find((u) => emailKey.get(u.email) === key);
      if (!user) throw new Error(`Falta ${key}`);
      return deriveActor(
        { id: user._id.toString(), role: user.role },
        {
          enrollments: enrollments
            .filter((e) => e.studentId.equals(user._id))
            .map((e) => ({ courseId: e.courseId.toString() })),
          subjects: subjects.map((s) => ({
            id: s._id.toString(),
            courseIds: s.courseIds.map(String),
            teacherIds: s.teacherIds.map(String),
          })),
          courses: courses.map((c) => ({
            id: c._id.toString(),
            ...(c.tutorId ? { tutorId: c.tutorId.toString() } : {}),
            ...(c.delegateId ? { delegateId: c.delegateId.toString() } : {}),
            ...(c.subdelegateId ? { subdelegateId: c.subdelegateId.toString() } : {}),
          })),
        },
      );
    };

    expect(keyOf(daw.tutorId ?? '')).toBe('tutorDaw');
    const exam = {
      action: 'entry:create' as const,
      entry: {
        type: 'exam' as const,
        courseId: daw._id.toString(),
        subjectId: bd._id.toString(),
        visibility: 'course' as const,
      },
    };
    expect(can(actor('profeBd'), exam)).toBe(true);
    expect(can(actor('profeSmr'), exam)).toBe(false);
    expect(can(actor('delegadoDaw'), exam)).toBe(false);
    expect(
      can(actor('delegadoDaw'), {
        action: 'entry:create',
        entry: { type: 'group_note', courseId: daw._id.toString(), visibility: 'teachers' },
      }),
    ).toBe(true);
    expect(
      can(actor('alumnoSmr1'), { action: 'calendar:read', courseId: daw._id.toString() }),
    ).toBe(false);
    expect(
      can(actor('alumnoSmr1'), { action: 'calendar:read', courseId: smr._id.toString() }),
    ).toBe(true);
    expect(
      can(actor('tutorDaw'), { action: 'course:setDelegates', courseId: daw._id.toString() }),
    ).toBe(true);
    expect(can(actor('admin'), { action: 'settings:update' })).toBe(true);
  });
});
