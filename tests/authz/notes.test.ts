import { describe, expect, it } from 'vitest';
import { can, deriveActor, type Actor, type EntryRef } from '../../src/authz/index.js';
import type { Role } from '../../src/modules/users/model.js';

// Privacidad de las notas (P5, P6) en la matriz de permisos. Datos inventados.
const DAW = 'curso-1daw';
const SMR = 'curso-2smr';

function persona(id: string, role: Role, enrolledIn: string[] = []): Actor {
  return deriveActor(
    { id, role },
    {
      enrollments: enrolledIn.map((courseId) => ({ courseId })),
      subjects: [
        { id: 'prog', courseIds: [DAW], teacherIds: ['profeDAW'] },
        { id: 'so', courseIds: [SMR], teacherIds: ['profeSMR'] },
      ],
      courses: [
        { id: DAW, tutorId: 'tutoraDAW', delegateId: 'delegada', subdelegateId: 'subdelegado' },
        { id: SMR },
      ],
    },
  );
}

const people = {
  autora: persona('autora', 'student', [DAW]),
  companero: persona('companero', 'student', [DAW]),
  delegada: persona('delegada', 'student', [DAW]),
  subdelegado: persona('subdelegado', 'student', [DAW]),
  alumnoSMR: persona('alumnoSMR', 'student', [SMR]),
  profeDAW: persona('profeDAW', 'teacher'),
  tutoraDAW: persona('tutoraDAW', 'teacher'),
  profeSMR: persona('profeSMR', 'teacher'),
  admin: persona('admin', 'admin'),
};
type Name = keyof typeof people;
const everyone = Object.keys(people) as Name[];

const allowed = (
  action: 'entry:read' | 'entry:update' | 'entry:delete' | 'entry:hide',
  entry: EntryRef,
) => everyone.filter((n) => can(people[n], { action, entry }));

describe('notas personales (P5)', () => {
  const note = (authorId: string, extra: Partial<EntryRef> = {}): EntryRef => ({
    type: 'personal_note',
    authorId,
    visibility: 'private',
    hidden: false,
    deleted: false,
    ...extra,
  });

  it('solo su autor la ve, la edita y la borra; nadie la oculta', () => {
    for (const author of everyone) {
      const entry = note(people[author].id);
      expect(allowed('entry:read', entry), author).toEqual([author]);
      expect(allowed('entry:update', entry), author).toEqual([author]);
      expect(allowed('entry:delete', entry), author).toEqual([author]);
      expect(allowed('entry:hide', entry), author).toEqual([]);
    }
  });

  it('ni la administración ni el profesorado del curso de la autora la ven', () => {
    const entry = note('autora');
    for (const name of ['admin', 'profeDAW', 'tutoraDAW', 'delegada'] as const) {
      expect(can(people[name], { action: 'entry:read', entry })).toBe(false);
    }
  });

  it('aunque por un error tuviera curso o visibilidad pública, sigue siendo privada', () => {
    expect(allowed('entry:read', note('autora', { courseId: DAW }))).toEqual(['autora']);
    expect(allowed('entry:read', note('autora', { visibility: 'course' }))).toEqual(['autora']);
    expect(allowed('entry:read', note('autora', { courseId: DAW, visibility: 'course' }))).toEqual([
      'autora',
    ]);
  });

  it('borrada, ni su autora la ve', () => {
    expect(allowed('entry:read', note('autora', { deleted: true }))).toEqual([]);
    expect(allowed('entry:update', note('autora', { deleted: true }))).toEqual([]);
  });

  it('crearla: cualquiera, siempre privada y sin curso', () => {
    for (const name of everyone) {
      const actor = people[name];
      expect(
        can(actor, {
          action: 'entry:create',
          entry: { type: 'personal_note', visibility: 'private' },
        }),
      ).toBe(true);
      for (const visibility of ['course', 'teachers'] as const) {
        expect(
          can(actor, { action: 'entry:create', entry: { type: 'personal_note', visibility } }),
        ).toBe(false);
      }
      expect(
        can(actor, {
          action: 'entry:create',
          entry: { type: 'personal_note', visibility: 'private', courseId: DAW },
        }),
      ).toBe(false);
    }
  });
});

describe('notas del grupo (P6)', () => {
  const groupNote = (extra: Partial<EntryRef> = {}): EntryRef => ({
    type: 'group_note',
    courseId: DAW,
    authorId: 'delegada',
    visibility: 'course',
    hidden: false,
    deleted: false,
    ...extra,
  });
  const dawStaff: Name[] = ['profeDAW', 'tutoraDAW'];

  it('solo el delegado o el subdelegado las crean, nunca privadas', () => {
    const creators = everyone.filter((n) =>
      can(people[n], {
        action: 'entry:create',
        entry: { type: 'group_note', courseId: DAW, visibility: 'teachers' },
      }),
    );
    expect(creators).toEqual(['delegada', 'subdelegado']);
    expect(
      can(people.delegada, {
        action: 'entry:create',
        entry: { type: 'group_note', courseId: DAW, visibility: 'private' },
      }),
    ).toBe(false);
    // En otro curso no es delegada.
    expect(
      can(people.delegada, {
        action: 'entry:create',
        entry: { type: 'group_note', courseId: SMR, visibility: 'course' },
      }),
    ).toBe(false);
  });

  it('"todo el curso": la ven el curso y su profesorado, no otros cursos ni la administración', () => {
    expect(allowed('entry:read', groupNote())).toEqual([
      'autora',
      'companero',
      'delegada',
      'subdelegado',
      ...dawStaff,
    ]);
  });

  it('"solo profesorado" u oculta: el profesorado del curso y quien la escribió', () => {
    expect(allowed('entry:read', groupNote({ visibility: 'teachers' }))).toEqual([
      'delegada',
      ...dawStaff,
    ]);
    expect(allowed('entry:read', groupNote({ hidden: true }))).toEqual(['delegada', ...dawStaff]);
  });

  it('con datos incoherentes (privada o sin curso), solo la ve quien la escribió', () => {
    expect(allowed('entry:read', groupNote({ visibility: 'private' }))).toEqual(['delegada']);
    expect(allowed('entry:read', groupNote({ courseId: undefined }))).toEqual(['delegada']);
  });

  it('ocultarla: solo el profesorado del curso; la autora no', () => {
    expect(allowed('entry:hide', groupNote())).toEqual(dawStaff);
    expect(allowed('entry:hide', groupNote({ hidden: true }))).toEqual(dawStaff);
    expect(allowed('entry:hide', groupNote({ deleted: true }))).toEqual([]);
  });

  it('editarla o borrarla: solo quien la escribió, y mientras siga siendo delegada', () => {
    expect(allowed('entry:update', groupNote())).toEqual(['delegada']);
    expect(allowed('entry:delete', groupNote({ authorId: 'subdelegado' }))).toEqual([
      'subdelegado',
    ]);
    // Una nota de alguien que ya no es delegado: nadie la edita.
    expect(allowed('entry:update', groupNote({ authorId: 'companero' }))).toEqual([]);
  });
});
