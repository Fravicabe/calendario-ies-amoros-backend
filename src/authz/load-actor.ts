import type { Types } from 'mongoose';
import type { Request } from 'express';
import { getAuth } from '../modules/auth/middleware.js';
import { Course, delegateSubjectsOf } from '../modules/courses/model.js';
import { Enrollment } from '../modules/enrollments/model.js';
import { Subject } from '../modules/subjects/model.js';
import type { Role } from '../modules/users/model.js';
import { deriveActor, type Actor, type ActorData } from './actor.js';

const str = (id: Types.ObjectId | null | undefined) => (id ? id.toString() : undefined);

/**
 * Lee de la base de datos lo necesario para derivar el actor. Solo consulta lo que afecta
 * a su rol: la administración no pertenece a ningún curso.
 */
export async function loadActorData(user: { id: Types.ObjectId; role: Role }): Promise<ActorData> {
  if (user.role === 'student') {
    const [enrollments, courses] = await Promise.all([
      Enrollment.find({ studentId: user.id }, { courseId: 1 }).lean(),
      Course.find(
        { $or: [{ delegateId: user.id }, { subdelegateId: user.id }] },
        { delegateId: 1, subdelegateId: 1, delegateSubjects: 1 },
      ).lean(),
    ]);
    return {
      enrollments: enrollments.map((e) => ({ courseId: e.courseId.toString() })),
      subjects: [],
      courses: courses.map((c) => ({
        id: c._id.toString(),
        delegateId: str(c.delegateId),
        subdelegateId: str(c.subdelegateId),
        delegateSubjectIds: delegateSubjectsOf(c).map((d) => d.subjectId.toString()),
      })),
    };
  }
  if (user.role === 'teacher') {
    const [subjects, courses] = await Promise.all([
      Subject.find({ teacherIds: user.id }, { courseIds: 1, teacherIds: 1 }).lean(),
      Course.find({ tutorId: user.id }, { tutorId: 1 }).lean(),
    ]);
    return {
      enrollments: [],
      subjects: subjects.map((s) => ({
        id: s._id.toString(),
        courseIds: s.courseIds.map((id) => id.toString()),
        teacherIds: s.teacherIds.map((id) => id.toString()),
      })),
      courses: courses.map((c) => ({ id: c._id.toString(), tutorId: str(c.tutorId) })),
    };
  }
  return { enrollments: [], subjects: [], courses: [] };
}

export async function loadActor(user: {
  id: Types.ObjectId;
  role: Role;
  headOfStudies?: boolean | undefined;
  legacyManager?: boolean | undefined;
}): Promise<Actor> {
  return deriveActor(
    {
      id: user.id.toString(),
      role: user.role,
      headOfStudies: user.headOfStudies,
      legacyManager: user.legacyManager,
    },
    await loadActorData(user),
  );
}

/**
 * Actor de la petición (401 si no hay sesión). Se calcula una vez por petición: así un
 * cambio de tutoría o una retirada de curso tiene efecto en la siguiente petición.
 */
export async function getActor(req: Request): Promise<Actor> {
  const auth = getAuth(req);
  req.actor ??= await loadActor(auth.user);
  return req.actor;
}
