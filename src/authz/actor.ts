import type { Role } from '../modules/users/model.js';

/**
 * Quién hace la petición y qué papel tiene en cada curso. Se calcula en cada petición a
 * partir de la base de datos, así que un cambio (quitar una tutoría, retirar a un alumno)
 * tiene efecto inmediato. Los identificadores van como texto para compararlos fácilmente.
 */
export interface Actor {
  id: string;
  role: Role;
  /** Alumnado: cursos en los que está matriculado. */
  enrolledCourses: ReadonlySet<string>;
  /** Alumnado: cursos de los que es delegado o subdelegado (y en los que sigue matriculado). */
  delegateCourses: ReadonlySet<string>;
  /** Delegado o subdelegado: pares `curso:asignatura` en los que el profesorado le deja publicar. */
  delegateSubjects: ReadonlySet<string>;
  /** Profesorado: cursos donde imparte alguna asignatura ("profesor del curso"). */
  teachingCourses: ReadonlySet<string>;
  /** Profesorado: pares `curso:asignatura` que imparte. */
  teachingSubjects: ReadonlySet<string>;
  /** Profesorado: cursos de los que es tutor. */
  tutorCourses: ReadonlySet<string>;
  /** Profesorado con permiso de jefatura de estudios (P9): actúa como profesor de todos los cursos. */
  headOfStudies: boolean;
  /** Profesorado nombrado responsable de Legado (spec 002): gestiona todos los objetos. */
  legacyManager: boolean;
}

/** Datos de la base de datos con los que se deriva el actor. */
export interface ActorData {
  enrollments: readonly { courseId: string }[];
  subjects: readonly { id: string; courseIds: readonly string[]; teacherIds: readonly string[] }[];
  courses: readonly {
    id: string;
    tutorId?: string | undefined;
    delegateId?: string | undefined;
    subdelegateId?: string | undefined;
    delegateSubjectIds?: readonly string[] | undefined;
  }[];
}

export const subjectKey = (courseId: string, subjectId: string) => `${courseId}:${subjectId}`;

/**
 * Deriva los papeles contextuales. Cada papel solo se concede al rol que le corresponde:
 * un alumno nunca será "profesor del curso" aunque un error en los datos lo pusiera en una
 * asignatura, y un profesor nunca será delegado.
 */
export function deriveActor(
  user: {
    id: string;
    role: Role;
    headOfStudies?: boolean | undefined;
    legacyManager?: boolean | undefined;
  },
  data: ActorData,
): Actor {
  const enrolled = new Set<string>();
  const delegate = new Set<string>();
  const delegateSubjects = new Set<string>();
  const teaching = new Set<string>();
  const teachingSubjects = new Set<string>();
  const tutor = new Set<string>();

  if (user.role === 'student') {
    for (const e of data.enrollments) enrolled.add(e.courseId);
    for (const c of data.courses) {
      const named = c.delegateId === user.id || c.subdelegateId === user.id;
      if (named && enrolled.has(c.id)) {
        delegate.add(c.id);
        for (const s of c.delegateSubjectIds ?? []) delegateSubjects.add(subjectKey(c.id, s));
      }
    }
  }

  if (user.role === 'teacher') {
    for (const s of data.subjects) {
      if (!s.teacherIds.includes(user.id)) continue;
      for (const courseId of s.courseIds) {
        teaching.add(courseId);
        teachingSubjects.add(subjectKey(courseId, s.id));
      }
    }
    for (const c of data.courses) if (c.tutorId === user.id) tutor.add(c.id);
  }

  return {
    id: user.id,
    role: user.role,
    enrolledCourses: enrolled,
    delegateCourses: delegate,
    delegateSubjects,
    teachingCourses: teaching,
    teachingSubjects,
    tutorCourses: tutor,
    // Solo un profesor puede tener jefatura, aunque los datos digan otra cosa.
    headOfStudies: user.role === 'teacher' && user.headOfStudies === true,
    legacyManager: user.role === 'teacher' && user.legacyManager === true,
  };
}
