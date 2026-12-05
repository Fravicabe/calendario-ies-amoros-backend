import { describe, expect, it } from 'vitest';
import { STAFF_EMAIL_DOMAIN, STUDENT_EMAIL_DOMAIN } from '../../src/lib/validators.js';
import { SEED_COURSES, SEED_SUBJECTS, SEED_USERS } from '../../src/seed/data.js';
import { isLocalMongoUri } from '../../src/seed/seed.js';

const byKey = new Map(SEED_USERS.map((u) => [u.key, u]));
const courseKeys = new Set(SEED_COURSES.map((c) => c.key));

describe('datos de prueba', () => {
  it('claves y correos únicos', () => {
    expect(byKey.size).toBe(SEED_USERS.length);
    expect(new Set(SEED_USERS.map((u) => u.email)).size).toBe(SEED_USERS.length);
  });

  it('cada correo lleva el dominio de su rol y marca claramente que es de prueba', () => {
    for (const u of SEED_USERS) {
      const domain = u.role === 'student' ? STUDENT_EMAIL_DOMAIN : STAFF_EMAIL_DOMAIN;
      expect(u.email.endsWith(domain)).toBe(true);
      expect(u.email).toContain('.prueba@');
      expect(u.name).toContain('Prueba');
    }
  });

  it('tutor, delegados y asignaturas apuntan a personas y cursos que existen y con el rol adecuado', () => {
    for (const c of SEED_COURSES) {
      if (c.tutorKey) expect(byKey.get(c.tutorKey)?.role).toBe('teacher');
      for (const k of [c.delegateKey, c.subdelegateKey].filter((x) => x !== undefined)) {
        expect(c.studentKeys).toContain(k);
      }
      for (const k of c.studentKeys) expect(byKey.get(k)?.role).toBe('student');
    }
    for (const s of SEED_SUBJECTS) {
      for (const k of s.courseKeys) expect(courseKeys.has(k)).toBe(true);
      for (const k of s.teacherKeys) expect(byKey.get(k)?.role).toBe('teacher');
    }
  });

  it('hay al menos un administrador, un tutor con delegado y una asignatura en varios cursos', () => {
    expect(SEED_USERS.some((u) => u.role === 'admin')).toBe(true);
    expect(SEED_COURSES.some((c) => c.tutorKey && c.delegateKey && c.subdelegateKey)).toBe(true);
    expect(SEED_SUBJECTS.some((s) => s.courseKeys.length > 1)).toBe(true);
  });
});

describe('guarda contra bases de datos reales', () => {
  it.each([
    'mongodb://localhost:27017/calendario',
    'mongodb://127.0.0.1/calendario',
    'mongodb://usuario:clave@localhost/calendario?authSource=admin',
    'mongodb://[::1]:27017',
    'mongodb://localhost',
    'mongodb://localhost?directConnection=true',
  ])('permite %s', (uri) => {
    expect(isLocalMongoUri(uri)).toBe(true);
  });

  it.each([
    'mongodb+srv://usuario:clave@cluster0.abcde.mongodb.net/calendario',
    'mongodb://cluster0-shard-00-00.abcde.mongodb.net:27017/calendario',
    'mongodb://localhost.evil.example/calendario',
    'mongodb://usuario@evil.example/localhost',
    'mongodb://evil.example/?x=@localhost/',
    '',
  ])('rechaza %s', (uri) => {
    expect(isLocalMongoUri(uri)).toBe(false);
  });
});
