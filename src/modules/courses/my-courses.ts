import { trusted, type Types } from 'mongoose';
import { Enrollment } from '../enrollments/model.js';
import { Subject } from '../subjects/model.js';
import type { Role } from '../users/model.js';
import { Course, delegateSubjectsOf } from './model.js';

export type CourseRole = 'student' | 'delegate' | 'subdelegate' | 'teacher' | 'tutor';

export interface MyCourse {
  id: string;
  name: string;
  academicYear: string;
  roles: CourseRole[];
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

  // Nombres de las asignaturas en las que publica el delegado: el alumnado no puede pedir
  // la lista de asignaturas, así que van aquí.
  const delegatedIds = courses.flatMap((c) => delegateSubjectsOf(c).map((d) => d.subjectId));
  const subjectNames = new Map(
    delegatedIds.length === 0
      ? []
      : (await Subject.find({ _id: trusted({ $in: delegatedIds }) }, { name: 1 }).lean()).map(
          (s) => [s._id.toString(), s.name],
        ),
  );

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
    // El resto del alumnado no necesita saber en qué asignaturas publica el delegado.
    const seesDelegateSubjects = roles.some((r) => r !== 'student');
    return {
      id: course._id.toString(),
      name: course.name,
      academicYear: course.academicYear,
      roles,
      delegateSubjects: seesDelegateSubjects
        ? delegateSubjectsOf(course)
            .map((d) => d.subjectId.toString())
            .filter((id) => subjectNames.has(id))
            .map((id) => ({ id, name: subjectNames.get(id) ?? '' }))
            .sort((a, b) => a.name.localeCompare(b.name, 'es'))
        : [],
    };
  });
}
