import type { Types } from 'mongoose';
import { Settings } from '../modules/settings/model.js';
import { Course } from '../modules/courses/model.js';
import { Enrollment } from '../modules/enrollments/model.js';
import { Subject } from '../modules/subjects/model.js';
import { User } from '../modules/users/model.js';
import { hashPassword } from '../modules/auth/password.js';
import { SEED_ACADEMIC_YEAR, SEED_COURSES, SEED_SUBJECTS, SEED_USERS } from './data.js';

const LOCAL_URI = /^mongodb:\/\/(?:[^@/]*@)?(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|\?|$)/;

/** Solo bases de datos del propio equipo: así no se mezclan datos de prueba con los reales. */
export function isLocalMongoUri(uri: string): boolean {
  return LOCAL_URI.test(uri);
}

export interface SeedResult {
  users: number;
  courses: number;
  subjects: number;
  enrollments: number;
}

/**
 * Carga el centro inventado. Se puede ejecutar varias veces: cada elemento se identifica por
 * su correo, o por su nombre y año, y se actualiza en lugar de duplicarse.
 * Todas las cuentas quedan activas con la misma contraseña (la que se pasa por parámetro).
 */
export async function seedDatabase(password: string): Promise<SeedResult> {
  const passwordHash = await hashPassword(password);
  const ids = new Map<string, Types.ObjectId>();

  for (const u of SEED_USERS) {
    const user = await User.findOneAndUpdate(
      { email: u.email },
      { $set: { name: u.name, role: u.role, locale: u.locale, status: 'active', passwordHash } },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );
    ids.set(u.key, user._id);
  }
  const id = (key: string) => {
    const found = ids.get(key);
    if (!found) throw new Error(`Falta ${key} en los datos de prueba`);
    return found;
  };

  const courseIds = new Map<string, Types.ObjectId>();
  for (const c of SEED_COURSES) {
    const course = await Course.findOneAndUpdate(
      { name: c.name, academicYear: SEED_ACADEMIC_YEAR },
      {
        $set: {
          cycle: c.cycle,
          level: c.level,
          archived: false,
          ...(c.tutorKey ? { tutorId: id(c.tutorKey) } : {}),
          ...(c.delegateKey ? { delegateId: id(c.delegateKey) } : {}),
          ...(c.subdelegateKey ? { subdelegateId: id(c.subdelegateKey) } : {}),
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );
    courseIds.set(c.key, course._id);
  }
  const courseId = (key: string) => {
    const found = courseIds.get(key);
    if (!found) throw new Error(`Falta el curso ${key} en los datos de prueba`);
    return found;
  };

  const subjectIds = new Map<string, Types.ObjectId[]>();
  for (const s of SEED_SUBJECTS) {
    const subject = await Subject.findOneAndUpdate(
      { name: s.name, academicYear: SEED_ACADEMIC_YEAR },
      {
        $set: {
          courseIds: s.courseKeys.map(courseId),
          teacherIds: s.teacherKeys.map(id),
        },
      },
      { upsert: true, returnDocument: 'after', runValidators: true, setDefaultsOnInsert: true },
    );
    for (const courseKey of s.courseKeys) {
      subjectIds.set(courseKey, [...(subjectIds.get(courseKey) ?? []), subject._id]);
    }
  }

  let enrollments = 0;
  for (const c of SEED_COURSES) {
    for (const studentKey of c.studentKeys) {
      await Enrollment.findOneAndUpdate(
        { studentId: id(studentKey), courseId: courseId(c.key) },
        { $set: { subjectIds: subjectIds.get(c.key) ?? [] } },
        { upsert: true, setDefaultsOnInsert: true },
      );
      enrollments += 1;
    }
  }

  // Los límites por defecto, para que el panel de administración tenga algo que mostrar.
  await Settings.findOneAndUpdate(
    { key: 'global' },
    {},
    { upsert: true, setDefaultsOnInsert: true },
  );

  return {
    users: SEED_USERS.length,
    courses: SEED_COURSES.length,
    subjects: SEED_SUBJECTS.length,
    enrollments,
  };
}
