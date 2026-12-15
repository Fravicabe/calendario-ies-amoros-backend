import { trusted, type Types } from 'mongoose';
import { Enrollment } from '../enrollments/model.js';
import { Subject } from '../subjects/model.js';
import type { Role } from '../users/model.js';
import { Course, delegatesCanPublish } from './model.js';

export type CourseRole = 'student' | 'delegate' | 'subdelegate' | 'teacher' | 'tutor';

export interface MyCourse {
  id: string;
  name: string;
  academicYear: string;
  roles: CourseRole[];
  /** Profesorado, delegado y subdelegado: si el tutor deja publicar al delegado. */
  delegatesCanPublish: boolean;
  delegateSubjects: { id: string; name: string }[];
}

/**
 * Cursos no archivados del usuario y qué papel tiene en cada uno.
 * Alumnado: cursos en los que está matriculado. Profesorado: cursos donde imparte alguna
 * asignatura o es tutor. La administración no pertenece a ningún curso.
 */
export async function listMyCourses(user: { id: Types.ObjectId; role: Role }): Promise<MyCourse[]> {
  if (user.role === 'admin') return [];

  const teaching = new Set<string>();
  let courseIds: Types.ObjectId[];
  if (user.role === 'student') {
    const enrollments = await Enrollment.find({ studentId: user.id }).lean();
    courseIds = enrollments.map((e) => e.courseId);
  } else {
    const subjects = await Subject.find({ teacherIds: user.id }).lean();
    courseIds = subjects.flatMap((s) => s.courseIds);
    for (const id of courseIds) teaching.add(id.toString());
    const tutored = await Course.find({ tutorId: user.id, archived: false }).lean();
    courseIds.push(...tutored.map((c) => c._id));
  }

  const courses = await Course.find({
    _id: trusted({ $in: courseIds }),
    archived: false,
  })
    .sort({ name: 1 })
    .lean();

  // Asignaturas en las que publica el delegado (todas las de su curso, si el tutor le deja):
  // el alumnado no puede pedir la lista de asignaturas, así que van aquí.
  const isDelegateOf = (course: (typeof courses)[number]) =>
    user.role === 'student' &&
    (course.delegateId?.equals(user.id) === true || course.subdelegateId?.equals(user.id) === true);
  const publishing = courses.filter((c) => isDelegateOf(c) && delegatesCanPublish(c));
  const subjectsByCourse = new Map<string, { id: string; name: string }[]>();
  if (publishing.length > 0) {
    const subjects = await Subject.find(
      { courseIds: trusted({ $in: publishing.map((c) => c._id) }) },
      { name: 1, courseIds: 1 },
    ).lean();
    for (const subject of subjects) {
      for (const courseId of subject.courseIds) {
        const key = courseId.toString();
        const list = subjectsByCourse.get(key) ?? [];
        list.push({ id: subject._id.toString(), name: subject.name });
        subjectsByCourse.set(key, list);
      }
    }
  }

  return courses.map((course) => {
    const roles: CourseRole[] = [];
    if (user.role === 'student') {
      roles.push('student');
      if (course.delegateId?.equals(user.id)) roles.push('delegate');
      if (course.subdelegateId?.equals(user.id)) roles.push('subdelegate');
    } else {
      if (teaching.has(course._id.toString())) roles.push('teacher');
      if (course.tutorId?.equals(user.id)) roles.push('tutor');
    }
    // El resto del alumnado no necesita saber si publica el delegado.
    const seesPermission = roles.some((r) => r !== 'student');
    const canPublish = delegatesCanPublish(course);
    return {
      id: course._id.toString(),
      name: course.name,
      academicYear: course.academicYear,
      roles,
      delegatesCanPublish: seesPermission && canPublish,
      delegateSubjects:
        isDelegateOf(course) && canPublish
          ? [...(subjectsByCourse.get(course._id.toString()) ?? [])].sort((a, b) =>
              a.name.localeCompare(b.name, 'es', { numeric: true }),
            )
          : [],
    };
  });
}
