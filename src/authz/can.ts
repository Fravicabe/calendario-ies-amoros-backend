import { AppError } from '../lib/errors.js';
import { subjectKey, type Actor } from './actor.js';

export type EntryType = 'exam' | 'assignment' | 'event' | 'personal_note' | 'group_note';
export type Visibility = 'course' | 'teachers' | 'private';

/** Acciones que solo dependen del rol (panel de administración y listas generales). */
export type GlobalAction =
  | 'course:list'
  | 'course:create'
  | 'course:update'
  | 'subject:list'
  | 'subject:create'
  | 'subject:update'
  | 'teacher:list'
  | 'teacher:create'
  | 'admin:list'
  | 'admin:create'
  | 'admin:remove'
  | 'headOfStudies:manage'
  | 'account:resetTwoFactor'
  | 'settings:read'
  | 'settings:update'
  | 'stats:read'
  | 'schoolCalendar:read'
  | 'schoolCalendar:update'
  | 'schoolCalendar:editDays'
  | 'ical:manage'
  /** Legado (spec 002): proponer un objeto y pedirlo son cosas del alumnado. */
  | 'legacy:propose'
  | 'legacy:request'
  /** Ver quién donó o tiene cada objeto, y el historial de un alumno (RF-L02, RF-L03). */
  | 'legacy:seeNames'
  /** Listas de gestión: pendientes, préstamos activos y vencidos, cifras del panel. */
  | 'legacy:overview'
  | 'legacyManager:manage';

/** Acciones sobre un curso concreto. */
export type CourseAction =
  | 'course:setDelegates'
  | 'course:setDelegatesPublish'
  | 'student:list'
  | 'student:admit'
  | 'student:remove'
  | 'calendar:read'
  | 'workload:read'
  | 'entry:history';

export interface NewEntry {
  type: EntryType;
  courseId?: string | undefined;
  subjectId?: string | undefined;
  visibility: Visibility;
}

export interface EntryRef extends NewEntry {
  authorId: string;
  hidden: boolean;
  deleted: boolean;
}

export type Check =
  | { action: GlobalAction }
  | { action: CourseAction; courseId: string }
  | { action: 'entry:create'; entry: NewEntry }
  | { action: 'entry:read' | 'entry:update' | 'entry:delete' | 'entry:hide'; entry: EntryRef }
  /** Gestionar un objeto de Legado: `relatedCourseIds` son los cursos donde se imparte su asignatura. */
  | { action: 'legacy:manage'; relatedCourseIds: readonly string[] }
  /** Reenviar una invitación: `courseIds` son los cursos del alumno (vacío si es profesor). */
  | { action: 'invitation:resend'; courseIds: readonly string[] };

/**
 * Solo la administración: cuentas de administración y el permiso de jefatura. Así, una
 * contraseña de jefatura robada no sirve para darse más poder ni para echar a nadie (P9).
 */
const ADMIN_ONLY: ReadonlySet<GlobalAction> = new Set([
  'admin:list',
  'admin:create',
  'admin:remove',
  'headOfStudies:manage',
  // Quitar la verificación en dos pasos de alguien que perdió el móvil.
  'account:resetTwoFactor',
]);

/** El panel del centro: la administración (como respaldo) y la jefatura de estudios. */
const MANAGEMENT: ReadonlySet<GlobalAction> = new Set([
  'course:create',
  'course:update',
  'subject:create',
  'subject:update',
  'teacher:list',
  'teacher:create',
  'settings:read',
  'settings:update',
  'stats:read',
  'schoolCalendar:update',
  'legacyManager:manage',
]);

const isManager = (actor: Actor) => actor.role === 'admin' || actor.headOfStudies;

/** Gestiona todo Legado: administración, jefatura y responsables de Legado. */
const isLegacyManager = (actor: Actor) => isManager(actor) || actor.legacyManager;

/** Profesor que imparte en el curso o es su tutor. La jefatura cuenta en todos los cursos. */
const isCourseStaff = (actor: Actor, courseId: string) =>
  actor.headOfStudies || actor.teachingCourses.has(courseId) || actor.tutorCourses.has(courseId);

/**
 * Gestiona el alumnado del curso (admitir, cambiar el nombre, retirar, reenviar invitaciones):
 * quien imparte en él, su tutor (aunque no tenga ninguna asignatura en el curso), la jefatura
 * y la administración.
 */
const managesStudents = (actor: Actor, courseId: string) =>
  isManager(actor) || actor.teachingCourses.has(courseId) || actor.tutorCourses.has(courseId);

/** Cualquiera que pertenece al curso: su alumnado, su profesorado y su tutor. */
/** Profesorado del curso, su tutor o la jefatura: ven el curso entero. */
export function seesWholeCourse(actor: Actor, courseId: string): boolean {
  return isCourseStaff(actor, courseId);
}

const isCourseMember = (actor: Actor, courseId: string) =>
  actor.enrolledCourses.has(courseId) || isCourseStaff(actor, courseId);

function canGlobal(actor: Actor, action: GlobalAction): boolean {
  if (ADMIN_ONLY.has(action)) return actor.role === 'admin';
  if (MANAGEMENT.has(action)) return isManager(actor);
  if (action === 'course:list' || action === 'subject:list') return actor.role !== 'student';
  // Añadir o quitar días no lectivos sueltos: profesorado y administración.
  if (action === 'schoolCalendar:editDays') return actor.role !== 'student';
  if (action === 'legacy:propose' || action === 'legacy:request') return actor.role === 'student';
  if (action === 'legacy:seeNames') return actor.role !== 'student';
  // La tutoría gestiona los objetos de sus cursos, así que también ve las listas.
  if (action === 'legacy:overview') return isLegacyManager(actor) || actor.tutorCourses.size > 0;
  // schoolCalendar:read e ical:manage: cualquier usuario con sesión.
  return true;
}

function canCourse(actor: Actor, action: CourseAction, courseId: string): boolean {
  switch (action) {
    // Nombrar delegados y dejarles publicar exámenes y entregas: solo el tutor.
    case 'course:setDelegates':
    case 'course:setDelegatesPublish':
      return actor.tutorCourses.has(courseId);
    // La administración también gestiona el alumnado de cualquier curso: así se puede
    // probar la aplicación o ayudar a un curso sin que haya profesorado dado de alta.
    case 'student:admit':
    case 'student:remove':
      return managesStudents(actor, courseId);
    case 'calendar:read':
      return isCourseMember(actor, courseId);
    case 'student:list':
      return actor.role === 'admin' || isCourseStaff(actor, courseId);
    // El alumnado también ve la carga de su curso (solo cifras, de sus asignaturas).
    case 'workload:read':
      return isCourseMember(actor, courseId);
    case 'entry:history':
      return isCourseStaff(actor, courseId);
  }
}

/** ¿Puede crear esta entrada? Reglas del modelo de datos (`entries`). */
function canCreateEntry(actor: Actor, entry: NewEntry): boolean {
  if (entry.type === 'personal_note') {
    return entry.courseId === undefined && entry.visibility === 'private';
  }
  if (entry.courseId === undefined) return false;
  switch (entry.type) {
    case 'exam':
    case 'assignment':
      // La jefatura publica en cualquier asignatura; el servicio comprueba que se imparte
      // en ese curso. El delegado, en cualquier asignatura del curso si el tutor se lo permite.
      return (
        entry.visibility === 'course' &&
        entry.subjectId !== undefined &&
        (actor.headOfStudies ||
          actor.teachingSubjects.has(subjectKey(entry.courseId, entry.subjectId)) ||
          (actor.delegateCourses.has(entry.courseId) &&
            actor.delegatePublishCourses.has(entry.courseId)))
      );
    case 'event':
      return entry.visibility === 'course' && isCourseStaff(actor, entry.courseId);
    case 'group_note':
      return entry.visibility !== 'private' && actor.delegateCourses.has(entry.courseId);
  }
}

function canReadEntry(actor: Actor, entry: EntryRef): boolean {
  if (entry.deleted) return false;
  const isAuthor = entry.authorId === actor.id;
  // Una nota personal es privada pase lo que pase con sus otros campos.
  if (entry.type === 'personal_note') return isAuthor;
  if (entry.visibility === 'private' || entry.courseId === undefined) return isAuthor;
  const staff = isCourseStaff(actor, entry.courseId);
  // Una nota oculta o "solo profesorado" la ven el profesorado del curso y quien la escribió.
  if (entry.hidden || entry.visibility === 'teachers') return staff || isAuthor;
  return isCourseMember(actor, entry.courseId);
}

/**
 * Editar o borrar: su autor, mientras conserve el papel con el que la creó. La jefatura
 * también corrige exámenes, entregas y eventos de otros (por ejemplo, de un profesor de
 * baja); el historial guarda quién hizo cada cambio. Las notas del alumnado, nunca.
 */
function canChangeEntry(actor: Actor, entry: EntryRef): boolean {
  if (entry.deleted) return false;
  if (entry.authorId === actor.id) return canCreateEntry(actor, entry);
  if (entry.type === 'exam' || entry.type === 'assignment' || entry.type === 'event') {
    if (actor.headOfStudies) return true;
  }
  // Quien imparte la asignatura corrige los exámenes y entregas de esa asignatura en el
  // curso, también los que publicó el delegado con su permiso.
  return (
    (entry.type === 'exam' || entry.type === 'assignment') &&
    entry.courseId !== undefined &&
    entry.subjectId !== undefined &&
    actor.teachingSubjects.has(subjectKey(entry.courseId, entry.subjectId))
  );
}

export function can(actor: Actor, check: Check): boolean {
  switch (check.action) {
    case 'entry:create':
      return canCreateEntry(actor, check.entry);
    case 'entry:read':
      return canReadEntry(actor, check.entry);
    case 'entry:update':
    case 'entry:delete':
      return canChangeEntry(actor, check.entry);
    case 'entry:hide':
      return (
        !check.entry.deleted &&
        check.entry.type === 'group_note' &&
        check.entry.courseId !== undefined &&
        isCourseStaff(actor, check.entry.courseId)
      );
    case 'legacy:manage':
      return (
        isLegacyManager(actor) || check.relatedCourseIds.some((id) => actor.tutorCourses.has(id))
      );
    case 'invitation:resend':
      return check.courseIds.length === 0
        ? isManager(actor)
        : check.courseIds.some((id) => managesStudents(actor, id));
    default:
      return 'courseId' in check
        ? canCourse(actor, check.action, check.courseId)
        : canGlobal(actor, check.action);
  }
}

/**
 * Lanza un error si no está permitido. Sobre recursos concretos responde 404, como si no
 * existieran, para no revelar cursos o entradas ajenos. En acciones generales, 403.
 */
export function authorize(actor: Actor, check: Check): void {
  if (can(actor, check)) return;
  if ('courseId' in check || 'entry' in check || 'courseIds' in check) {
    throw new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
  }
  throw new AppError(403, 'FORBIDDEN', 'No tienes permiso para hacer esto');
}
