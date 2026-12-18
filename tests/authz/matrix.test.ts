import { describe, expect, it } from 'vitest';
import {
  authorize,
  can,
  deriveActor,
  type Actor,
  type ActorData,
  type Check,
  type EntryRef,
} from '../../src/authz/index.js';
import { AppError } from '../../src/lib/errors.js';
import type { Role } from '../../src/modules/users/model.js';

// Centro inventado: dos cursos y tres asignaturas (IPE se imparte en los dos).
const DAW = 'curso-1daw';
const SMR = 'curso-2smr';

const data: ActorData = {
  enrollments: [],
  subjects: [
    { id: 'bd', courseIds: [DAW], teacherIds: ['profeBD', 'alumnoColado'] },
    { id: 'ipe', courseIds: [DAW, SMR], teacherIds: ['profeIPE'] },
    { id: 'so', courseIds: [SMR], teacherIds: ['tutorDAW'] },
  ],
  courses: [
    {
      id: DAW,
      tutorId: 'tutorDAW',
      delegateId: 'delegadoDAW',
      subdelegateId: 'exDelegado',
      // El tutor de DAW deja al delegado publicar exámenes y entregas del curso.
      delegatesCanPublish: true,
    },
    { id: SMR, delegateId: 'profeBD' },
  ],
};

function persona(
  id: string,
  role: Role,
  enrolledIn: string[] = [],
  headOfStudies = false,
  legacyManager = false,
): Actor {
  return deriveActor(
    { id, role, headOfStudies, legacyManager },
    { ...data, enrollments: enrolledIn.map((courseId) => ({ courseId })) },
  );
}

const personas = {
  admin: persona('admin', 'admin'),
  profeBD: persona('profeBD', 'teacher'),
  profeIPE: persona('profeIPE', 'teacher'),
  tutorDAW: persona('tutorDAW', 'teacher'),
  // Jefatura de estudios (P9): profesora sin asignaturas propias.
  jefa: persona('jefa', 'teacher', [], true),
  // Responsable de Legado (spec 002): profesor sin asignaturas ni tutoría.
  legado: persona('legado', 'teacher', [], false, true),
  alumnoDAW: persona('alumnoDAW', 'student', [DAW]),
  delegadoDAW: persona('delegadoDAW', 'student', [DAW]),
  alumnoSMR: persona('alumnoSMR', 'student', [SMR]),
  // Datos incoherentes que no deben dar permisos: un alumno puesto como profesor de BD y un
  // subdelegado que ya no está matriculado en el curso.
  alumnoColado: persona('alumnoColado', 'student', [SMR]),
  exDelegado: persona('exDelegado', 'student', [SMR]),
  // La marca de jefatura en un alumno no da nada.
  alumnoJefe: persona('alumnoJefe', 'student', [SMR], true),
  // Ni la marca de responsable de Legado.
  alumnoLegado: persona('alumnoLegado', 'student', [SMR], false, true),
};
type Name = keyof typeof personas;
const ALL = Object.keys(personas) as Name[];
const STAFF: Name[] = ['admin', 'profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'legado'];
const STUDENTS = ALL.filter((name) => !STAFF.includes(name));
const MANAGERS: Name[] = ['admin', 'jefa'];

function entry(partial: Partial<EntryRef> & Pick<EntryRef, 'type' | 'authorId'>): EntryRef {
  return { courseId: DAW, visibility: 'course', hidden: false, deleted: false, ...partial };
}

const examBD = entry({ type: 'exam', subjectId: 'bd', authorId: 'profeBD' });
const eventDAW = entry({ type: 'event', authorId: 'tutorDAW' });
const noteForTeachers = entry({
  type: 'group_note',
  authorId: 'delegadoDAW',
  visibility: 'teachers',
});
const noteForCourse = entry({ type: 'group_note', authorId: 'delegadoDAW' });
const hiddenNote = { ...noteForCourse, hidden: true };
const personalNote: EntryRef = {
  type: 'personal_note',
  authorId: 'alumnoDAW',
  visibility: 'private',
  hidden: false,
  deleted: false,
};

/** Cada fila: comprobación y quién tiene permiso. El resto debe recibir un "no". */
const MATRIX: [string, Check, Name[]][] = [
  // Administración
  ['crear curso', { action: 'course:create' }, MANAGERS],
  ['editar curso', { action: 'course:update' }, MANAGERS],
  ['crear asignatura', { action: 'subject:create' }, MANAGERS],
  ['editar asignatura', { action: 'subject:update' }, MANAGERS],
  ['listar profesorado', { action: 'teacher:list' }, MANAGERS],
  ['dar de alta profesor', { action: 'teacher:create' }, MANAGERS],
  ['listar administración', { action: 'admin:list' }, ['admin']],
  ['invitar a administración', { action: 'admin:create' }, ['admin']],
  ['retirar una cuenta de administración', { action: 'admin:remove' }, ['admin']],
  ['dar o quitar jefatura', { action: 'headOfStudies:manage' }, ['admin']],
  ['quitar el doble factor a otra cuenta', { action: 'account:resetTwoFactor' }, ['admin']],
  ['leer límites', { action: 'settings:read' }, MANAGERS],
  ['ver estadísticas del centro', { action: 'stats:read' }, MANAGERS],
  ['cambiar límites', { action: 'settings:update' }, MANAGERS],
  ['cambiar calendario escolar', { action: 'schoolCalendar:update' }, MANAGERS],
  ['listar cursos', { action: 'course:list' }, STAFF],
  ['listar asignaturas', { action: 'subject:list' }, STAFF],
  ['añadir o quitar días no lectivos', { action: 'schoolCalendar:editDays' }, STAFF],
  ['ver calendario escolar', { action: 'schoolCalendar:read' }, ALL],
  ['gestionar enlace iCal', { action: 'ical:manage' }, ALL],
  // Legado (spec 002)
  ['proponer un objeto de Legado', { action: 'legacy:propose' }, STUDENTS],
  ['pedir un objeto de Legado', { action: 'legacy:request' }, STUDENTS],
  ['ver nombres en Legado e historial de un alumno', { action: 'legacy:seeNames' }, STAFF],
  [
    'ver las listas de gestión de Legado',
    { action: 'legacy:overview' },
    ['admin', 'tutorDAW', 'jefa', 'legado'],
  ],
  ['nombrar responsables de Legado', { action: 'legacyManager:manage' }, MANAGERS],
  [
    'gestionar un objeto de IPE (DAW y SMR)',
    { action: 'legacy:manage', relatedCourseIds: [DAW, SMR] },
    ['admin', 'tutorDAW', 'jefa', 'legado'],
  ],
  [
    'gestionar un objeto de SO (solo SMR, sin tutor)',
    { action: 'legacy:manage', relatedCourseIds: [SMR] },
    ['admin', 'jefa', 'legado'],
  ],
  [
    'gestionar un objeto de una asignatura que ya no se imparte',
    { action: 'legacy:manage', relatedCourseIds: [] },
    ['admin', 'jefa', 'legado'],
  ],
  // Curso
  ['nombrar delegados de DAW', { action: 'course:setDelegates', courseId: DAW }, ['tutorDAW']],
  ['nombrar delegados de SMR (sin tutor)', { action: 'course:setDelegates', courseId: SMR }, []],
  [
    'ver alumnado de DAW',
    { action: 'student:list', courseId: DAW },
    ['admin', 'profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    // El tutor de DAW no imparte en DAW, pero gestiona su alumnado igualmente.
    'admitir alumnos en DAW',
    { action: 'student:admit', courseId: DAW },
    ['admin', 'profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'admitir alumnos en SMR (sin tutor)',
    { action: 'student:admit', courseId: SMR },
    ['admin', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'retirar alumnos de DAW',
    { action: 'student:remove', courseId: DAW },
    ['admin', 'profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'retirar alumnos de SMR',
    { action: 'student:remove', courseId: SMR },
    ['admin', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'ver calendario de DAW',
    { action: 'calendar:read', courseId: DAW },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'alumnoDAW', 'delegadoDAW'],
  ],
  [
    'ver carga de DAW',
    { action: 'workload:read', courseId: DAW },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'alumnoDAW', 'delegadoDAW'],
  ],
  [
    'ver historial de DAW',
    { action: 'entry:history', courseId: DAW },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  // Invitaciones
  [
    'reenviar invitación de alumno de DAW',
    { action: 'invitation:resend', courseIds: [DAW] },
    ['admin', 'profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  ['reenviar invitación de profesor', { action: 'invitation:resend', courseIds: [] }, MANAGERS],
  // Crear entradas
  [
    'crear examen de BD en DAW',
    {
      action: 'entry:create',
      entry: { type: 'exam', courseId: DAW, subjectId: 'bd', visibility: 'course' },
    },
    ['profeBD', 'jefa', 'delegadoDAW'],
  ],
  [
    'crear entrega de IPE en DAW (el permiso del tutor vale para todas las asignaturas)',
    {
      action: 'entry:create',
      entry: { type: 'assignment', courseId: DAW, subjectId: 'ipe', visibility: 'course' },
    },
    ['profeIPE', 'jefa', 'delegadoDAW'],
  ],
  [
    'crear evento en DAW (el permiso del delegado no lo cubre)',
    {
      action: 'entry:create',
      entry: { type: 'event', courseId: DAW, subjectId: 'bd', visibility: 'course' },
    },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'crear entrega de IPE en SMR',
    {
      action: 'entry:create',
      entry: { type: 'assignment', courseId: SMR, subjectId: 'ipe', visibility: 'course' },
    },
    ['profeIPE', 'jefa'],
  ],
  [
    'crear examen sin asignatura',
    { action: 'entry:create', entry: { type: 'exam', courseId: DAW, visibility: 'course' } },
    [],
  ],
  [
    'crear examen solo para profesorado',
    {
      action: 'entry:create',
      entry: { type: 'exam', courseId: DAW, subjectId: 'bd', visibility: 'teachers' },
    },
    [],
  ],
  [
    'crear examen sin curso',
    { action: 'entry:create', entry: { type: 'exam', subjectId: 'bd', visibility: 'course' } },
    [],
  ],
  [
    'crear evento en DAW',
    { action: 'entry:create', entry: { type: 'event', courseId: DAW, visibility: 'course' } },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'crear evento privado en DAW',
    { action: 'entry:create', entry: { type: 'event', courseId: DAW, visibility: 'private' } },
    [],
  ],
  [
    'crear nota del grupo en DAW',
    {
      action: 'entry:create',
      entry: { type: 'group_note', courseId: DAW, visibility: 'teachers' },
    },
    ['delegadoDAW'],
  ],
  [
    'crear nota del grupo privada',
    { action: 'entry:create', entry: { type: 'group_note', courseId: DAW, visibility: 'private' } },
    [],
  ],
  [
    'crear nota del grupo en SMR',
    { action: 'entry:create', entry: { type: 'group_note', courseId: SMR, visibility: 'course' } },
    [],
  ],
  [
    'crear nota personal',
    { action: 'entry:create', entry: { type: 'personal_note', visibility: 'private' } },
    ALL,
  ],
  [
    'crear nota personal en un curso',
    {
      action: 'entry:create',
      entry: { type: 'personal_note', courseId: DAW, visibility: 'private' },
    },
    [],
  ],
  [
    'crear nota personal visible',
    { action: 'entry:create', entry: { type: 'personal_note', visibility: 'course' } },
    [],
  ],
  // Leer entradas
  [
    'ver examen de DAW',
    { action: 'entry:read', entry: examBD },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'alumnoDAW', 'delegadoDAW'],
  ],
  ['ver examen borrado', { action: 'entry:read', entry: { ...examBD, deleted: true } }, []],
  [
    'ver nota solo profesorado',
    { action: 'entry:read', entry: noteForTeachers },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'delegadoDAW'],
  ],
  [
    'ver nota del grupo para el curso',
    { action: 'entry:read', entry: noteForCourse },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'alumnoDAW', 'delegadoDAW'],
  ],
  [
    'ver nota del grupo oculta',
    { action: 'entry:read', entry: hiddenNote },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa', 'delegadoDAW'],
  ],
  ['ver nota personal ajena', { action: 'entry:read', entry: personalNote }, ['alumnoDAW']],
  // Cambiar entradas
  // La jefatura corrige o borra exámenes, entregas y eventos de otros (P9), nunca notas.
  ['editar examen de BD', { action: 'entry:update', entry: examBD }, ['profeBD', 'jefa']],
  ['borrar examen de BD', { action: 'entry:delete', entry: examBD }, ['profeBD', 'jefa']],
  ['borrar evento de DAW', { action: 'entry:delete', entry: eventDAW }, ['tutorDAW', 'jefa']],
  [
    'editar examen de BD que puso el delegado',
    { action: 'entry:update', entry: { ...examBD, authorId: 'delegadoDAW' } },
    ['delegadoDAW', 'profeBD', 'jefa'],
  ],
  [
    'editar examen de IPE que puso el delegado',
    { action: 'entry:update', entry: { ...examBD, subjectId: 'ipe', authorId: 'delegadoDAW' } },
    ['delegadoDAW', 'profeIPE', 'jefa'],
  ],
  ['editar nota del grupo', { action: 'entry:update', entry: noteForTeachers }, ['delegadoDAW']],
  // Permiso del delegado para publicar exámenes y entregas: solo el tutor del curso.
  [
    'dejar publicar al delegado de DAW',
    { action: 'course:setDelegatesPublish', courseId: DAW },
    ['tutorDAW'],
  ],
  [
    'dejar publicar al delegado de SMR (sin tutor)',
    { action: 'course:setDelegatesPublish', courseId: SMR },
    [],
  ],
  ['editar nota personal', { action: 'entry:update', entry: personalNote }, ['alumnoDAW']],
  ['editar entrada borrada', { action: 'entry:update', entry: { ...examBD, deleted: true } }, []],
  [
    'ocultar nota del grupo',
    { action: 'entry:hide', entry: noteForCourse },
    ['profeBD', 'profeIPE', 'tutorDAW', 'jefa'],
  ],
  [
    'ocultar nota borrada',
    { action: 'entry:hide', entry: { ...noteForCourse, deleted: true } },
    [],
  ],
  ['ocultar un examen', { action: 'entry:hide', entry: examBD }, []],
  ['ocultar nota personal', { action: 'entry:hide', entry: personalNote }, []],
];

describe('matriz de permisos (T009)', () => {
  for (const [label, check, allowed] of MATRIX) {
    it(label, () => {
      const result = Object.fromEntries(ALL.map((name) => [name, can(personas[name], check)]));
      const expected = Object.fromEntries(ALL.map((name) => [name, allowed.includes(name)]));
      expect(result).toEqual(expected);
    });
  }
});

describe('papeles contextuales', () => {
  it('un alumno nunca recibe papeles de profesor, aunque los datos lo digan', () => {
    expect(personas.alumnoColado.teachingCourses.size).toBe(0);
    expect(personas.alumnoColado.teachingSubjects.size).toBe(0);
  });

  it('un profesor nunca es delegado ni alumno', () => {
    expect(personas.profeBD.delegateCourses.size).toBe(0);
    expect(personas.profeBD.enrolledCourses.size).toBe(0);
  });

  it('un delegado que ya no está matriculado pierde el papel', () => {
    expect(personas.exDelegado.delegateCourses.has(DAW)).toBe(false);
    expect(personas.exDelegado.delegatePublishCourses.size).toBe(0);
  });

  it('sin el permiso del tutor, el delegado no publica exámenes ni entregas', () => {
    const sinPermiso = deriveActor(
      { id: 'delegadoDAW', role: 'student' },
      {
        ...data,
        enrollments: [{ courseId: DAW }],
        courses: data.courses.map((c) => ({ ...c, delegatesCanPublish: undefined })),
      },
    );
    expect(sinPermiso.delegateCourses.has(DAW)).toBe(true);
    for (const type of ['exam', 'assignment'] as const) {
      const entry = { type, courseId: DAW, subjectId: 'bd', visibility: 'course' as const };
      expect(can(sinPermiso, { action: 'entry:create', entry })).toBe(false);
    }
  });

  it('la jefatura solo se concede a profesorado', () => {
    expect(personas.jefa.headOfStudies).toBe(true);
    expect(personas.alumnoJefe.headOfStudies).toBe(false);
    expect(persona('adminJefe', 'admin', [], true).headOfStudies).toBe(false);
  });

  it('el tutor lo es aunque no imparta en el curso', () => {
    expect([...personas.tutorDAW.tutorCourses]).toEqual([DAW]);
    expect(personas.tutorDAW.teachingCourses.has(DAW)).toBe(false);
  });

  it('la administración no pertenece a ningún curso', () => {
    const { admin } = personas;
    const sizes = [admin.enrolledCourses, admin.teachingCourses, admin.tutorCourses].map(
      (s) => s.size,
    );
    expect(sizes).toEqual([0, 0, 0]);
  });
});

describe('authorize', () => {
  const thrown = (fn: () => void) => {
    try {
      fn();
    } catch (error) {
      return error as AppError;
    }
    throw new Error('no lanzó');
  };

  it('no hace nada si está permitido', () => {
    expect(() => {
      authorize(personas.admin, { action: 'course:create' });
    }).not.toThrow();
  });

  it('acción general no permitida → 403 FORBIDDEN', () => {
    const error = thrown(() => {
      authorize(personas.profeBD, { action: 'course:create' });
    });
    expect(error).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it.each<Check>([
    { action: 'calendar:read', courseId: SMR },
    { action: 'entry:read', entry: personalNote },
    { action: 'invitation:resend', courseIds: [SMR] },
  ])('recurso ajeno → 404 NOT_FOUND, como si no existiera (%j)', (check) => {
    const error = thrown(() => {
      authorize(personas.profeBD, check);
    });
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
