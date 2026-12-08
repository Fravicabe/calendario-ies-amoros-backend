import { trusted, type Types } from 'mongoose';
import { authorize, can, type Actor } from '../../authz/index.js';
import { academicYearOf } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { eq } from '../../lib/mongo.js';
import { afterCursor, toPage, type Page } from '../../lib/pagination.js';
import { Course } from '../courses/model.js';
import { Enrollment } from '../enrollments/model.js';
import { accentInsensitivePattern } from '../entries/service.js';
import { Subject } from '../subjects/model.js';
import { User } from '../users/model.js';
import { cleanImage } from './image.js';
import {
  closePendingRequests,
  LegacyItem,
  LegacyPhoto,
  MAX_PHOTOS,
  type LegacyAction,
  type LegacyItemDoc,
  type LegacyStatus,
} from './model.js';
import type {
  ApproveItemBody,
  CreateItemBody,
  LegacyItemResponse,
  ListItemsQuery,
  RegisterItemBody,
  UpdateItemBody,
} from './schemas.js';

/** Propuestas pendientes de aprobar que puede tener un alumno a la vez. */
export const MAX_PENDING_PROPOSALS = 5;
/** Propuestas (de cualquier estado) que puede hacer un alumno en 24 horas: frena proponer y anular sin fin. */
export const MAX_DAILY_PROPOSALS = 10;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface LegacyContext {
  actor: Actor;
  userId: Types.ObjectId;
  now: Date;
}

interface RelatedCourse {
  id: string;
  name: string;
}

export const itemNotFound = () => new AppError(404, 'NOT_FOUND', 'Recurso no encontrado');
export const invalidStatus = () =>
  new AppError(409, 'INVALID_STATUS', 'El objeto no está en un estado que lo permita');
const forbidden = () => new AppError(403, 'FORBIDDEN', 'No tienes permiso para hacer esto');

/** Nombre de asignatura comparable: sin mayúsculas, tildes ni espacios repetidos. */
export function subjectKeyOf(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** El curso académico actual y el siguiente (en verano ya se preparan los cursos nuevos). */
export function activeYears(now: Date): string[] {
  const current = academicYearOf(now);
  const start = Number(current.slice(0, 4)) + 1;
  return [current, `${String(start)}-${String(start + 1)}`];
}

/**
 * Cursos relacionados de cada clave de asignatura: los que este curso académico (o el
 * siguiente) tienen una asignatura con ese nombre.
 */
export async function relatedCoursesByKey(
  keys: readonly string[],
  now: Date,
): Promise<Map<string, RelatedCourse[]>> {
  const result = new Map<string, RelatedCourse[]>(keys.map((key) => [key, []]));
  if (keys.length === 0) return result;
  const subjects = await Subject.find(
    { academicYear: trusted({ $in: activeYears(now) }) },
    { name: 1, courseIds: 1 },
  ).lean();
  const courseIdsByKey = new Map<string, Set<string>>();
  for (const subject of subjects) {
    const key = subjectKeyOf(subject.name);
    if (!result.has(key)) continue;
    const ids = courseIdsByKey.get(key) ?? new Set<string>();
    for (const id of subject.courseIds) ids.add(id.toString());
    courseIdsByKey.set(key, ids);
  }
  const allIds = [...new Set([...courseIdsByKey.values()].flatMap((ids) => [...ids]))];
  const courses = await Course.find(
    { _id: trusted({ $in: allIds }), archived: trusted({ $ne: true }) },
    { name: 1 },
  ).lean();
  const names = new Map(courses.map((c) => [c._id.toString(), c.name]));
  for (const [key, ids] of courseIdsByKey) {
    result.set(
      key,
      [...ids]
        .filter((id) => names.has(id))
        .map((id) => ({ id, name: names.get(id) ?? '' }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    );
  }
  return result;
}

/** Lo donó esta persona. Un objeto registrado sin donante no es de nadie. */
export const isDonor = (item: Pick<LegacyItemDoc, 'donorId'>, userId: Types.ObjectId) =>
  item.donorId?.equals(userId) === true;

const canManageWith = (actor: Actor, related: readonly RelatedCourse[]) =>
  can(actor, { action: 'legacy:manage', relatedCourseIds: related.map((c) => c.id) });

/** Lo ve quien lo propuso y el personal; el resto del alumnado, solo si está disponible. */
function canSee(ctx: LegacyContext, item: LegacyItemDoc): boolean {
  return (
    item.status === 'available' ||
    isDonor(item, ctx.userId) ||
    can(ctx.actor, { action: 'legacy:seeNames' })
  );
}

export async function namesOf(ids: readonly Types.ObjectId[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const users = await User.find(
    { _id: trusted({ $in: [...new Set(ids.map(String))] }) },
    { name: 1 },
  ).lean();
  return new Map(users.map((u) => [u._id.toString(), u.name]));
}

/** Convierte documentos en respuestas, con los nombres solo para el personal (RF-L02). */
export async function toResponses(
  ctx: LegacyContext,
  items: readonly LegacyItemDoc[],
): Promise<LegacyItemResponse[]> {
  const related = await relatedCoursesByKey([...new Set(items.map((i) => i.subjectKey))], ctx.now);
  const staff = can(ctx.actor, { action: 'legacy:seeNames' });
  const names = staff
    ? await namesOf(
        items.flatMap((i) => [...(i.donorId ? [i.donorId] : []), ...i.history.map((h) => h.by)]),
      )
    : new Map<string, string>();
  const person = (id: Types.ObjectId) => ({
    id: id.toString(),
    name: names.get(id.toString()) ?? '',
  });
  return items.map((item) => {
    const courses = related.get(item.subjectKey) ?? [];
    const base: LegacyItemResponse = {
      id: item._id.toString(),
      name: item.name,
      description: item.description,
      kind: item.kind,
      condition: item.condition,
      subjectName: item.subjectName,
      relatedCourses: courses,
      promotion: item.promotion
        ? { courseName: item.promotion.courseName, academicYear: item.promotion.academicYear }
        : null,
      status: item.status,
      location: item.location ?? null,
      photoIds: item.photoIds.map(String),
      mine: isDonor(item, ctx.userId),
      canManage: canManageWith(ctx.actor, courses),
      createdAt: (item as { createdAt?: Date }).createdAt?.toISOString() ?? ctx.now.toISOString(),
    };
    if (!staff) return base;
    return {
      ...base,
      donor: item.donorId ? person(item.donorId) : null,
      estimatedValueCents: item.estimatedValueCents ?? null,
      history: item.history.map((h) => ({
        at: h.at.toISOString(),
        action: h.action,
        by: person(h.by),
        note: h.note ?? null,
      })),
    };
  });
}

export async function loadItem(ctx: LegacyContext, id: Types.ObjectId): Promise<LegacyItemDoc> {
  const item = await LegacyItem.findById(id).lean<LegacyItemDoc>();
  if (!item || !canSee(ctx, item)) throw itemNotFound();
  return item;
}

/** Carga el objeto y comprueba que quien pide puede gestionarlo (403 si lo ve pero no). */
export async function loadManaged(ctx: LegacyContext, id: Types.ObjectId): Promise<LegacyItemDoc> {
  const item = await loadItem(ctx, id);
  const related = (await relatedCoursesByKey([item.subjectKey], ctx.now)).get(item.subjectKey);
  authorize(ctx.actor, {
    action: 'legacy:manage',
    relatedCourseIds: (related ?? []).map((c) => c.id),
  });
  return item;
}

async function canManageItem(ctx: LegacyContext, item: LegacyItemDoc): Promise<boolean> {
  const related = (await relatedCoursesByKey([item.subjectKey], ctx.now)).get(item.subjectKey);
  return canManageWith(ctx.actor, related ?? []);
}

export const historyEntry = (ctx: LegacyContext, action: LegacyAction, note?: string) => ({
  at: ctx.now,
  by: ctx.userId,
  action,
  ...(note === undefined ? {} : { note }),
});

export async function getItem(ctx: LegacyContext, id: Types.ObjectId) {
  const [response] = await toResponses(ctx, [await loadItem(ctx, id)]);
  return response;
}

/** L1: un alumno propone un objeto de una asignatura de uno de sus cursos. */
export async function proposeItem(ctx: LegacyContext, body: CreateItemBody) {
  authorize(ctx.actor, { action: 'legacy:propose' });
  const courseId = body.courseId.toLowerCase();
  if (!ctx.actor.enrolledCourses.has(courseId)) {
    throw new AppError(400, 'INVALID_COURSE', 'No estás matriculado en ese curso');
  }
  const [course, subject] = await Promise.all([
    Course.findById(courseId, { name: 1, academicYear: 1 }).lean(),
    Subject.findOne({ _id: eq(body.subjectId), courseIds: eq(courseId) }, { name: 1 }).lean(),
  ]);
  if (!course || !subject) {
    throw new AppError(400, 'INVALID_SUBJECT', 'La asignatura no se imparte en ese curso');
  }
  const [pending, lastDay] = await Promise.all([
    LegacyItem.countDocuments({ donorId: ctx.userId, status: 'proposed' }),
    LegacyItem.countDocuments({
      donorId: ctx.userId,
      createdAt: trusted({ $gte: new Date(ctx.now.getTime() - DAY_MS) }),
    }),
  ]);
  if (lastDay >= MAX_DAILY_PROPOSALS) {
    throw new AppError(
      429,
      'DAILY_PROPOSAL_LIMIT',
      'Has hecho demasiadas propuestas hoy: vuelve a intentarlo mañana',
    );
  }
  if (pending >= MAX_PENDING_PROPOSALS) {
    throw new AppError(
      409,
      'PROPOSAL_LIMIT',
      'Tienes demasiadas propuestas pendientes: espera a que las revisen',
    );
  }
  const created = await LegacyItem.create({
    name: body.name,
    description: body.description,
    kind: body.kind,
    condition: body.condition,
    subjectName: subject.name,
    subjectKey: subjectKeyOf(subject.name),
    donorId: ctx.userId,
    promotion: { courseName: course.name, academicYear: course.academicYear },
    noPeopleDeclared: body.noPeopleDeclared,
    history: [historyEntry(ctx, 'proposed')],
  });
  const [response] = await toResponses(ctx, [created.toObject<LegacyItemDoc>()]);
  return response;
}

/**
 * Quien gestiona registra un objeto que ya tiene en la mano (lo entregaron en persona):
 * queda disponible al momento, con su ubicación. El donante es un alumno del curso o nadie.
 */
export async function registerItem(ctx: LegacyContext, body: RegisterItemBody) {
  const [course, subject] = await Promise.all([
    Course.findOne({ _id: eq(body.courseId) }, { name: 1, academicYear: 1 }).lean(),
    Subject.findOne({ _id: eq(body.subjectId), courseIds: eq(body.courseId) }, { name: 1 }).lean(),
  ]);
  if (!course || !subject) {
    throw new AppError(400, 'INVALID_SUBJECT', 'La asignatura no se imparte en ese curso');
  }
  const subjectKey = subjectKeyOf(subject.name);
  const related = (await relatedCoursesByKey([subjectKey], ctx.now)).get(subjectKey) ?? [];
  authorize(ctx.actor, {
    action: 'legacy:manage',
    relatedCourseIds: [...related.map((c) => c.id), course._id.toString()],
  });
  if (body.donorId !== null) {
    const enrolled = await Enrollment.exists({
      studentId: eq(body.donorId),
      courseId: eq(body.courseId),
    });
    if (!enrolled) {
      throw new AppError(400, 'INVALID_DONOR', 'El donante no está matriculado en ese curso');
    }
  }
  const created = await LegacyItem.create({
    name: body.name,
    description: body.description,
    kind: body.kind,
    condition: body.condition,
    subjectName: subject.name,
    subjectKey,
    ...(body.donorId === null
      ? {}
      : {
          donorId: body.donorId,
          promotion: { courseName: course.name, academicYear: course.academicYear },
        }),
    status: 'available',
    location: body.location,
    ...(body.estimatedValueCents === undefined
      ? {}
      : { estimatedValueCents: body.estimatedValueCents }),
    noPeopleDeclared: body.noPeopleDeclared,
    history: [historyEntry(ctx, 'registered')],
  });
  const [response] = await toResponses(ctx, [created.toObject<LegacyItemDoc>()]);
  return response;
}

/** Cursos de este año (y del siguiente) en los que puedo registrar objetos. */
export async function registerCourses(ctx: LegacyContext) {
  const everywhere = can(ctx.actor, { action: 'legacy:manage', relatedCourseIds: [] });
  const tutorOf = [...ctx.actor.tutorCourses];
  if (!everywhere && tutorOf.length === 0) throw forbidden();
  const courses = await Course.find(
    {
      academicYear: trusted({ $in: activeYears(ctx.now) }),
      archived: trusted({ $ne: true }),
      ...(everywhere ? {} : { _id: trusted({ $in: tutorOf }) }),
    },
    { name: 1, academicYear: 1 },
  )
    .sort({ academicYear: 1, name: 1 })
    .lean();
  const subjects = await Subject.find(
    { courseIds: trusted({ $in: courses.map((c) => c._id) }) },
    { name: 1, courseIds: 1 },
  )
    .sort({ name: 1 })
    .lean();
  return {
    items: courses.map((course) => ({
      id: course._id.toString(),
      name: course.name,
      academicYear: course.academicYear,
      subjects: subjects
        .filter((s) => s.courseIds.some((id) => id.equals(course._id)))
        .map((s) => ({ id: s._id.toString(), name: s.name })),
    })),
  };
}

/** Alumnado de un curso, para elegir donante al registrar. */
export async function registerStudents(ctx: LegacyContext, courseId: Types.ObjectId) {
  authorize(ctx.actor, { action: 'legacy:manage', relatedCourseIds: [courseId.toString()] });
  const enrollments = await Enrollment.find({ courseId }, { studentId: 1 }).limit(500).lean();
  const users = await User.find(
    {
      _id: trusted({ $in: enrollments.map((e) => e.studentId) }),
      role: 'student',
      status: trusted({ $ne: 'disabled' }),
    },
    { name: 1 },
  )
    .sort({ name: 1 })
    .lean();
  return { items: users.map((u) => ({ id: u._id.toString(), name: u.name })) };
}

/** Catálogo. El alumnado solo ve lo disponible y lo que ha propuesto él. */
export async function listItems(
  ctx: LegacyContext,
  query: ListItemsQuery,
): Promise<Page<LegacyItemResponse>> {
  const staff = can(ctx.actor, { action: 'legacy:seeNames' });
  const clauses: Record<string, unknown>[] = [];
  if (query.mine) clauses.push({ donorId: ctx.userId });
  else if (!staff) {
    if (query.status !== undefined && query.status !== 'available') {
      return { items: [], nextCursor: null };
    }
    clauses.push({ status: 'available' });
  }
  if (query.status !== undefined) clauses.push({ status: eq(query.status) });
  if (query.subject !== undefined) clauses.push({ subjectKey: eq(subjectKeyOf(query.subject)) });
  if (query.q !== undefined) {
    clauses.push({ name: trusted({ $regex: accentInsensitivePattern(query.q), $options: 'i' }) });
  }
  if (query.courseId !== undefined) {
    const subjects = await Subject.find(
      { courseIds: eq(query.courseId), academicYear: trusted({ $in: activeYears(ctx.now) }) },
      { name: 1 },
    ).lean();
    clauses.push({
      subjectKey: trusted({ $in: [...new Set(subjects.map((s) => subjectKeyOf(s.name)))] }),
    });
  }
  const docs = await LegacyItem.find({ $and: [...clauses, afterCursor(query.cursor)] })
    .sort({ _id: 1 })
    .limit(query.limit + 1)
    .lean<LegacyItemDoc[]>();
  const page = toPage(docs, query.limit, (doc) => doc);
  return { items: await toResponses(ctx, page.items), nextCursor: page.nextCursor };
}

const DONOR_FIELDS = new Set(['name', 'description', 'kind', 'condition']);

/** Corrige los datos: quien gestiona, o el donante mientras está pendiente. */
export async function updateItem(ctx: LegacyContext, id: Types.ObjectId, body: UpdateItemBody) {
  const item = await loadItem(ctx, id);
  const manager = await canManageItem(ctx, item);
  if (!manager) {
    const pendingDonor = isDonor(item, ctx.userId) && item.status === 'proposed';
    if (!pendingDonor || Object.keys(body).some((key) => !DONOR_FIELDS.has(key))) throw forbidden();
  }
  // Campo a campo sobre el documento, como el resto de módulos: nada del cliente llega a
  // MongoDB como objeto de consulta o de actualización.
  const doc = await LegacyItem.findById(item._id).orFail(itemNotFound);
  if (body.name !== undefined) doc.name = body.name;
  if (body.description !== undefined) doc.description = body.description;
  if (body.kind !== undefined) doc.kind = body.kind;
  if (body.condition !== undefined) doc.condition = body.condition;
  if (body.location !== undefined) doc.location = body.location;
  if (body.estimatedValueCents !== undefined) {
    doc.estimatedValueCents = body.estimatedValueCents;
  }
  doc.history.push(historyEntry(ctx, 'edited'));
  await doc.save();
  return (await toResponses(ctx, [doc.toObject<LegacyItemDoc>()]))[0];
}

/**
 * Cambia el estado solo si sigue en `from`: si dos personas actúan a la vez, la segunda
 * recibe 409 en lugar de pisar el cambio de la primera.
 */
async function transition(
  ctx: LegacyContext,
  item: LegacyItemDoc,
  from: LegacyStatus,
  to: LegacyStatus,
  action: LegacyAction,
  extra: { set?: Record<string, unknown>; note?: string } = {},
) {
  if (item.status !== from) throw invalidStatus();
  const updated = await LegacyItem.findOneAndUpdate(
    { _id: item._id, status: from },
    {
      $set: { status: to, ...extra.set },
      $push: { history: historyEntry(ctx, action, extra.note) },
    },
    { returnDocument: 'after' },
  ).lean<LegacyItemDoc>();
  if (!updated) throw invalidStatus();
  return updated;
}

/** Borra las fotos de un objeto que no llegará al catálogo. */
async function dropPhotos(item: LegacyItemDoc) {
  if (item.photoIds.length === 0) return;
  await Promise.all([
    LegacyPhoto.deleteMany({ itemId: item._id }),
    LegacyItem.updateOne({ _id: item._id }, { $set: { photoIds: [] } }),
  ]);
}

/** L2: quien gestiona confirma que lo tiene, dice dónde queda y lo aprueba. */
export async function approveItem(ctx: LegacyContext, id: Types.ObjectId, body: ApproveItemBody) {
  const item = await loadManaged(ctx, id);
  const set: Record<string, unknown> = { location: body.location };
  if (body.estimatedValueCents !== undefined) set.estimatedValueCents = body.estimatedValueCents;
  const updated = await transition(ctx, item, 'proposed', 'available', 'approved', { set });
  return (await toResponses(ctx, [updated]))[0];
}

export async function rejectItem(ctx: LegacyContext, id: Types.ObjectId, reason: string) {
  const item = await loadManaged(ctx, id);
  const updated = await transition(ctx, item, 'proposed', 'rejected', 'rejected', {
    note: reason,
  });
  await dropPhotos(updated);
  return (await toResponses(ctx, [{ ...updated, photoIds: [] }]))[0];
}

/** El donante anula su propuesta antes de que la aprueben. */
export async function withdrawItem(ctx: LegacyContext, id: Types.ObjectId) {
  const item = await loadItem(ctx, id);
  if (!isDonor(item, ctx.userId)) throw forbidden();
  const updated = await transition(ctx, item, 'proposed', 'withdrawn', 'withdrawn');
  await dropPhotos(updated);
  return (await toResponses(ctx, [{ ...updated, photoIds: [] }]))[0];
}

/** Retira del catálogo un objeto disponible (perdido, roto, ya no sirve). */
export async function retireItem(ctx: LegacyContext, id: Types.ObjectId, reason: string) {
  const item = await loadManaged(ctx, id);
  const updated = await transition(ctx, item, 'available', 'retired', 'retired', { note: reason });
  await closePendingRequests(updated._id, ctx.now);
  return (await toResponses(ctx, [updated]))[0];
}

// --- Fotos ---

/** Subir o quitar fotos: quien gestiona, o el donante mientras está pendiente. */
async function loadForPhotos(ctx: LegacyContext, id: Types.ObjectId): Promise<LegacyItemDoc> {
  const item = await loadItem(ctx, id);
  if (item.status !== 'proposed' && item.status !== 'available') throw invalidStatus();
  if (await canManageItem(ctx, item)) return item;
  if (isDonor(item, ctx.userId) && item.status === 'proposed') return item;
  throw forbidden();
}

export async function addPhoto(ctx: LegacyContext, id: Types.ObjectId, body: unknown) {
  // Solo un binario: ni texto, ni listas, ni el objeto que deja el lector de JSON.
  if (typeof body === 'string' || Array.isArray(body) || !Buffer.isBuffer(body)) {
    throw new AppError(400, 'INVALID_IMAGE', 'La foto debe ser JPEG, PNG o WebP');
  }
  const item = await loadForPhotos(ctx, id);
  if (item.photoIds.length >= MAX_PHOTOS) throw photoLimit();
  const image = cleanImage(body);
  const photo = await LegacyPhoto.create({
    itemId: item._id,
    mime: image.mime,
    data: image.data,
    size: image.data.length,
    uploadedBy: ctx.userId,
  });
  // Condicional: con dos subidas a la vez, nunca más de MAX_PHOTOS.
  const result = await LegacyItem.updateOne(
    { _id: item._id, [`photoIds.${String(MAX_PHOTOS - 1)}`]: trusted({ $exists: false }) },
    { $push: { photoIds: photo._id } },
  );
  if (result.modifiedCount !== 1) {
    await LegacyPhoto.deleteOne({ _id: photo._id });
    throw photoLimit();
  }
  return getItem(ctx, id);
}

const photoLimit = () =>
  new AppError(409, 'PHOTO_LIMIT', `Como mucho ${String(MAX_PHOTOS)} fotos por objeto`);

export async function deletePhoto(ctx: LegacyContext, id: Types.ObjectId, photoId: Types.ObjectId) {
  const item = await loadForPhotos(ctx, id);
  if (!item.photoIds.some((p) => p.equals(photoId))) throw itemNotFound();
  await Promise.all([
    LegacyItem.updateOne({ _id: item._id }, { $pull: { photoIds: photoId } }),
    LegacyPhoto.deleteOne({ _id: photoId, itemId: item._id }),
  ]);
  return getItem(ctx, id);
}

/** La imagen, para quien puede ver su objeto. */
export async function getPhoto(
  ctx: LegacyContext,
  photoId: Types.ObjectId,
): Promise<{ mime: string; data: Buffer }> {
  const photo = await LegacyPhoto.findById(photoId).select('+data');
  if (!photo) throw itemNotFound();
  const item = await LegacyItem.findById(photo.itemId).lean<LegacyItemDoc>();
  if (!item || !canSee(ctx, item) || !item.photoIds.some((p) => p.equals(photoId))) {
    throw itemNotFound();
  }
  return { mime: photo.mime, data: photo.data };
}
