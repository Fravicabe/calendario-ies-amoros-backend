import { trusted, Types } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { toObjectIds } from '../../lib/ids.js';
import { eq } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { assertTeachers } from '../users/teachers.service.js';
import { Subject } from './model.js';
import type { CreateSubjectInput, SubjectResponse, UpdateSubjectInput } from './schemas.js';

/** Un curso no tiene tantas asignaturas: así la lista del alumnado cabe en una página. */
const MAX_STUDENT_SUBJECTS = 100;

interface SubjectDoc {
  _id: Types.ObjectId;
  name: string;
  academicYear: string;
  courseIds: Types.ObjectId[];
  teacherIds: Types.ObjectId[];
}

export const toSubjectResponse = (s: SubjectDoc): SubjectResponse => ({
  id: s._id.toString(),
  name: s.name,
  academicYear: s.academicYear,
  courseIds: s.courseIds.map((id) => id.toString()),
  teacherIds: s.teacherIds.map((id) => id.toString()),
});

export async function listSubjects(query: {
  academicYear?: string | undefined;
  courseId?: string | undefined;
  teacherId?: string | undefined;
  cursor?: string | undefined;
  limit: number;
}): Promise<Page<SubjectResponse>> {
  const filter = {
    ...(query.academicYear ? { academicYear: eq(query.academicYear) } : {}),
    // Se convierten a ObjectId: nunca pueden llegar como objeto con operadores.
    ...(query.courseId ? { courseIds: new Types.ObjectId(query.courseId) } : {}),
    ...(query.teacherId ? { teacherIds: new Types.ObjectId(query.teacherId) } : {}),
    ...afterCursor(query.cursor),
  };
  const docs = await Subject.find(filter)
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean<SubjectDoc[]>();
  return toPage(docs, query.limit, toSubjectResponse);
}

/**
 * Asignaturas de un curso que ve un alumno: si su matrícula tiene asignaturas concretas,
 * solo esas (como en su calendario). Sin `teacherIds`: no necesita saber quién las imparte.
 */
export async function listStudentSubjects(
  studentId: string,
  courseId: string,
): Promise<Page<SubjectResponse>> {
  const course = new Types.ObjectId(courseId);
  const enrollment = await Enrollment.findOne(
    { studentId: new Types.ObjectId(studentId), courseId: course },
    { subjectIds: 1 },
  ).lean();
  const only = enrollment?.subjectIds ?? [];
  const docs = await Subject.find({
    courseIds: course,
    ...(only.length > 0 ? { _id: trusted({ $in: only }) } : {}),
  })
    .sort({ _id: 1 })
    .limit(MAX_STUDENT_SUBJECTS)
    .lean<SubjectDoc[]>();
  return {
    items: docs.map((s) => ({ ...toSubjectResponse(s), teacherIds: [] })),
    nextCursor: null,
  };
}

/** Los cursos deben existir, ser del mismo año académico y no estar archivados. */
async function assertCourses(ids: readonly Types.ObjectId[], academicYear: string): Promise<void> {
  if (ids.length === 0) return;
  const found = await Course.countDocuments({
    _id: trusted({ $in: ids }),
    academicYear: eq(academicYear),
    archived: false,
  });
  if (found !== ids.length) {
    throw new AppError(
      400,
      'INVALID_COURSE',
      'Algún curso no existe, está archivado o es de otro año académico',
    );
  }
}

export async function createSubject(input: CreateSubjectInput): Promise<SubjectResponse> {
  const courseIds = toObjectIds(input.courseIds);
  const teacherIds = toObjectIds(input.teacherIds);
  await assertCourses(courseIds, input.academicYear);
  await assertTeachers(teacherIds);
  const subject = await Subject.create({
    name: input.name,
    academicYear: input.academicYear,
    courseIds,
    teacherIds,
  });
  return toSubjectResponse(subject);
}

export async function updateSubject(
  id: Types.ObjectId,
  input: UpdateSubjectInput,
): Promise<SubjectResponse> {
  const subject = await Subject.findById(id);
  if (!subject) throw new AppError(404, 'SUBJECT_NOT_FOUND', 'Asignatura no encontrada');

  if (input.name !== undefined) subject.name = input.name;
  if (input.courseIds !== undefined) {
    const courseIds = toObjectIds(input.courseIds);
    await assertCourses(courseIds, subject.academicYear);
    subject.courseIds = courseIds;
  }
  if (input.teacherIds !== undefined) {
    const teacherIds = toObjectIds(input.teacherIds);
    await assertTeachers(teacherIds);
    subject.teacherIds = teacherIds;
  }
  await subject.save();
  return toSubjectResponse(subject);
}
