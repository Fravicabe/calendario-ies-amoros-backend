import { trusted, Types } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { toObjectIds } from '../../lib/ids.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { Enrollment } from '../enrollments/model.js';
import { assertTeachers } from '../users/teachers.service.js';
import { Course, delegatesCanPublish } from './model.js';
import type {
  CourseResponse,
  CreateCourseInput,
  DelegatesInput,
  UpdateCourseInput,
} from './schemas.js';

interface CourseDoc {
  _id: Types.ObjectId;
  name: string;
  cycle: string;
  level: CourseResponse['level'];
  academicYear: string;
  tutorId?: Types.ObjectId | null;
  delegateId?: Types.ObjectId | null;
  subdelegateId?: Types.ObjectId | null;
  archived: boolean;
}

const idOrNull = (id: Types.ObjectId | null | undefined) => (id ? id.toString() : null);

export function toCourseResponse(course: CourseDoc): CourseResponse {
  return {
    id: course._id.toString(),
    name: course.name,
    cycle: course.cycle,
    level: course.level,
    academicYear: course.academicYear,
    tutorId: idOrNull(course.tutorId),
    delegateId: idOrNull(course.delegateId),
    subdelegateId: idOrNull(course.subdelegateId),
    archived: course.archived,
  };
}

export const courseNotFound = () => new AppError(404, 'COURSE_NOT_FOUND', 'Curso no encontrado');

const courseExists = () =>
  new AppError(409, 'COURSE_EXISTS', 'Ya existe un curso con ese nombre en ese año académico');

export async function listCourses(query: {
  academicYear?: string | undefined;
  archived?: 'true' | 'false' | undefined;
  cursor?: string | undefined;
  limit: number;
}): Promise<Page<CourseResponse>> {
  const filter = {
    archived: query.archived === 'true',
    ...(query.academicYear ? { academicYear: eq(query.academicYear) } : {}),
    ...afterCursor(query.cursor),
  };
  const docs = await Course.find(filter)
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean<CourseDoc[]>();
  return toPage(docs, query.limit, toCourseResponse);
}

export async function createCourse(input: CreateCourseInput): Promise<CourseResponse> {
  const tutorId = input.tutorId ? new Types.ObjectId(input.tutorId) : undefined;
  if (tutorId) await assertTeachers([tutorId]);
  try {
    const course = await Course.create({
      name: input.name,
      cycle: input.cycle,
      level: input.level,
      academicYear: input.academicYear,
      ...(tutorId ? { tutorId } : {}),
    });
    return toCourseResponse(course);
  } catch (error) {
    if (isDuplicateKeyError(error)) throw courseExists();
    throw error;
  }
}

export async function updateCourse(
  id: Types.ObjectId,
  input: UpdateCourseInput,
): Promise<CourseResponse> {
  const course = await Course.findById(id);
  if (!course) throw courseNotFound();

  if (input.name !== undefined) course.name = input.name;
  if (input.cycle !== undefined) course.cycle = input.cycle;
  if (input.level !== undefined) course.level = input.level;
  if (input.archived !== undefined) course.archived = input.archived;
  if (input.tutorId === null) course.tutorId = null;
  else if (input.tutorId !== undefined) {
    const tutorId = new Types.ObjectId(input.tutorId);
    await assertTeachers([tutorId]);
    course.tutorId = tutorId;
  }

  try {
    await course.save();
  } catch (error) {
    if (isDuplicateKeyError(error)) throw courseExists();
    throw error;
  }
  return toCourseResponse(course);
}

/**
 * Nombra o quita delegado y subdelegado. Los dos deben estar matriculados en el curso, que
 * no puede estar archivado. La autorización (ser tutor del curso) se comprueba antes.
 */
export async function setDelegates(
  courseId: Types.ObjectId,
  input: DelegatesInput,
): Promise<CourseResponse> {
  const course = await Course.findById(courseId);
  if (!course) throw courseNotFound();
  if (course.archived) {
    throw new AppError(409, 'COURSE_ARCHIVED', 'El curso está archivado y no admite cambios');
  }

  const named = toObjectIds(
    [input.delegateId, input.subdelegateId].filter((id): id is string => id !== null),
  );
  if (named.length > 0) {
    const enrolled = await Enrollment.countDocuments({
      courseId,
      studentId: trusted({ $in: named }),
    });
    if (enrolled !== named.length) {
      throw new AppError(
        400,
        'NOT_ENROLLED',
        'El delegado y el subdelegado deben ser alumnos matriculados en el curso',
      );
    }
  }

  course.delegateId = input.delegateId ? new Types.ObjectId(input.delegateId) : null;
  course.subdelegateId = input.subdelegateId ? new Types.ObjectId(input.subdelegateId) : null;
  await course.save();
  return toCourseResponse(course);
}

/**
 * El tutor deja (o deja de dejar) al delegado y al subdelegado publicar exámenes y entregas
 * de cualquier asignatura del curso. Lo ya publicado se queda al quitarlo; el delegado solo
 * deja de poder publicar o cambiar.
 */
export async function setDelegatesPublish(
  courseId: Types.ObjectId,
  allow: boolean,
  by: Types.ObjectId,
  now: Date = new Date(),
): Promise<{ delegatesCanPublish: boolean }> {
  const course = await Course.findById(courseId, { archived: 1, delegatesPublish: 1 }).lean();
  if (!course) throw courseNotFound();
  if (course.archived) {
    throw new AppError(409, 'COURSE_ARCHIVED', 'El curso está archivado y no admite cambios');
  }
  // Si ya lo tenía, se conserva quién y cuándo lo dio.
  if (allow !== delegatesCanPublish(course)) {
    await Course.updateOne(
      { _id: courseId },
      allow
        ? { $set: { delegatesPublish: { grantedBy: by, grantedAt: now } } }
        : { $set: { delegatesPublish: null } },
    );
  }
  return { delegatesCanPublish: allow };
}
