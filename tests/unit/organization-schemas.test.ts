import { describe, expect, it } from 'vitest';
import {
  createCourseBody,
  delegatesBody,
  listCoursesQuery,
  updateCourseBody,
} from '../../src/modules/courses/schemas.js';
import {
  createSubjectBody,
  MAX_SUBJECT_COURSES,
  updateSubjectBody,
} from '../../src/modules/subjects/schemas.js';
import { createTeacherBody } from '../../src/modules/users/schemas.js';

// Solo datos inventados.
const A = '665f1c2a9b1e8a0012345678';
const B = '665f1c2a9b1e8a0012345679';
const course = { name: '1º DAW', cycle: 'DAW', level: 'superior', academicYear: '2026-2027' };

describe('cursos', () => {
  it('acepta un curso válido con o sin tutor', () => {
    expect(createCourseBody.safeParse(course).success).toBe(true);
    expect(createCourseBody.safeParse({ ...course, tutorId: A }).success).toBe(true);
    expect(createCourseBody.safeParse({ ...course, tutorId: null }).success).toBe(true);
  });

  it.each([
    ['año no consecutivo', { ...course, academicYear: '2026-2028' }],
    ['nivel desconocido', { ...course, level: 'bachillerato' }],
    ['nombre vacío', { ...course, name: '   ' }],
    ['tutor con formato incorrecto', { ...course, tutorId: 'profe' }],
    ['campos de más', { ...course, archived: true }],
    ['operador de MongoDB', { ...course, tutorId: { $ne: null } }],
  ])('rechaza: %s', (_case, body) => {
    expect(createCourseBody.safeParse(body).success).toBe(false);
  });

  it('un cambio necesita al menos un campo; el tutor se quita con null', () => {
    expect(updateCourseBody.safeParse({}).success).toBe(false);
    expect(updateCourseBody.safeParse({ tutorId: null }).success).toBe(true);
    expect(updateCourseBody.safeParse({ archived: true }).success).toBe(true);
    expect(updateCourseBody.safeParse({ academicYear: '2027-2028' }).success).toBe(false);
  });

  it('delegado y subdelegado distintos, o vacíos', () => {
    expect(delegatesBody.safeParse({ delegateId: A, subdelegateId: B }).success).toBe(true);
    expect(delegatesBody.safeParse({ delegateId: null, subdelegateId: null }).success).toBe(true);
    expect(delegatesBody.safeParse({ delegateId: A, subdelegateId: null }).success).toBe(true);
    expect(delegatesBody.safeParse({ delegateId: A, subdelegateId: A }).success).toBe(false);
    expect(delegatesBody.safeParse({ delegateId: A, subdelegateId: A.toUpperCase() }).success).toBe(
      false,
    );
    expect(delegatesBody.safeParse({ delegateId: A }).success).toBe(false);
  });

  it('el filtro de archivados solo admite true o false', () => {
    expect(listCoursesQuery.safeParse({ archived: 'true' }).success).toBe(true);
    expect(listCoursesQuery.safeParse({ archived: 'si' }).success).toBe(false);
  });
});

describe('asignaturas', () => {
  it('cursos y profesorado son opcionales al crear', () => {
    const parsed = createSubjectBody.parse({ name: 'IPE II', academicYear: '2026-2027' });
    expect(parsed).toMatchObject({ courseIds: [], teacherIds: [] });
  });

  it('limita el número de cursos y exige identificadores válidos', () => {
    const many = Array.from({ length: MAX_SUBJECT_COURSES + 1 }, () => A);
    expect(
      createSubjectBody.safeParse({ name: 'X', academicYear: '2026-2027', courseIds: many })
        .success,
    ).toBe(false);
    expect(updateSubjectBody.safeParse({ teacherIds: ['x'] }).success).toBe(false);
    expect(updateSubjectBody.safeParse({}).success).toBe(false);
  });
});

describe('profesorado', () => {
  it('normaliza el correo y exige el dominio @edu.gva.es', () => {
    const parsed = createTeacherBody.parse({
      name: 'Profe Inventado',
      email: '  Profe.Inventado@EDU.GVA.ES ',
    });
    expect(parsed).toEqual({
      name: 'Profe Inventado',
      email: 'profe.inventado@edu.gva.es',
      locale: 'es',
    });
  });

  it.each(['alumno@alu.edu.gva.es', 'profe@gmail.com', '@edu.gva.es', 'pro fe@edu.gva.es'])(
    'rechaza %s',
    (email) => {
      expect(createTeacherBody.safeParse({ name: 'X', email }).success).toBe(false);
    },
  );
});
