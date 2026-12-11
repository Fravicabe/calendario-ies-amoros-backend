import { trusted, Types } from 'mongoose';
import { authorize } from '../../authz/index.js';
import { academicYearOf, addDays, madridDate } from '../../lib/dates.js';
import { AppError } from '../../lib/errors.js';
import { eq, isDuplicateKeyError } from '../../lib/mongo.js';
import { getLimits } from '../settings/service.js';
import { shouldRemindReturns } from './stats.service.js';
import { User } from '../users/model.js';
import {
  historyEntry,
  invalidStatus,
  isDonor,
  itemNotFound,
  loadItem,
  loadManaged,
  namesOf,
  toResponses,
  type LegacyContext,
} from './items.service.js';
import {
  closePendingRequests,
  LegacyItem,
  LegacyLoan,
  LegacyRequest,
  type LegacyItemDoc,
  type LegacyLoanDoc,
} from './model.js';
import type {
  HandoverBody,
  LegacyLoanResponse,
  LegacyRequestResponse,
  ReturnLoanBody,
} from './schemas.js';

/** Peticiones pendientes que puede tener un alumno a la vez (spec 002, aclaraciones). */
export const MAX_PENDING_REQUESTS = 3;
/** Peticiones (de cualquier estado) en 24 horas: frena pedir y cancelar sin fin. */
export const MAX_DAILY_REQUESTS = 15;

interface RequestDoc {
  _id: Types.ObjectId;
  itemId: Types.ObjectId;
  studentId: Types.ObjectId;
  reason: string;
  status: LegacyRequestResponse['status'];
  createdAt: Date;
}

const conflict = (code: string, message: string) => new AppError(409, code, message);

/** Un préstamo dura como mucho un año: basta para un curso entero. */
export const MAX_LOAN_DAYS = 366;

/** Día de devolución por defecto: el 30 de junio del curso académico en curso. */
export function defaultDueDate(now: Date): string {
  return `${academicYearOf(now).slice(5)}-06-30`;
}

/** Un préstamo vence cuando ya ha pasado su día de devolución (hora de Madrid). */
const isOverdue = (loan: { dueDate?: string | null; returnedAt?: Date | null }, now: Date) =>
  !loan.returnedAt && Boolean(loan.dueDate) && String(loan.dueDate) < madridDate(now);

const activeLoanFilter = (studentId: Types.ObjectId) => ({
  studentId,
  kind: 'loan' as const,
  returnedAt: trusted({ $exists: false }),
});

/** Situación de un alumno: préstamos activos, vencidos y peticiones pendientes. */
async function standingOf(studentId: Types.ObjectId, now: Date) {
  const [loans, pendingRequests, limits] = await Promise.all([
    LegacyLoan.find(activeLoanFilter(studentId), { dueDate: 1 }).lean(),
    LegacyRequest.countDocuments({ studentId, status: 'pending' }),
    getLimits(),
  ]);
  return {
    activeLoans: loans.length,
    overdue: loans.some((loan) => isOverdue(loan, now)),
    pendingRequests,
    maxActiveLoans: limits.maxActiveLoans,
  };
}

/** Comprueba que el alumno puede recibir este objeto (al pedirlo y otra vez al entregarlo). */
function assertCanReceive(
  standing: Awaited<ReturnType<typeof standingOf>>,
  item: Pick<LegacyItemDoc, 'kind'>,
) {
  if (standing.overdue) {
    throw conflict(
      'OVERDUE_LOAN',
      'Tienes un préstamo vencido: devuélvelo antes de pedir nada más',
    );
  }
  if (item.kind === 'loan' && standing.activeLoans >= standing.maxActiveLoans) {
    throw conflict('LOAN_LIMIT', 'Ya tienes el máximo de préstamos activos');
  }
}

/** L3: un alumno pide un objeto disponible explicando para qué lo necesita. */
export async function requestItem(ctx: LegacyContext, itemId: Types.ObjectId, reason: string) {
  authorize(ctx.actor, { action: 'legacy:request' });
  const item = await loadItem(ctx, itemId);
  if (item.status !== 'available') throw invalidStatus();
  if (isDonor(item, ctx.userId)) {
    throw conflict('OWN_ITEM', 'No puedes pedir un objeto que has donado tú');
  }
  const standing = await standingOf(ctx.userId, ctx.now);
  assertCanReceive(standing, item);
  if (standing.pendingRequests >= MAX_PENDING_REQUESTS) {
    throw conflict('REQUEST_LIMIT', 'Tienes demasiadas peticiones pendientes');
  }
  const lastDay = await LegacyRequest.countDocuments({
    studentId: ctx.userId,
    createdAt: trusted({ $gte: new Date(ctx.now.getTime() - 24 * 60 * 60 * 1000) }),
  });
  if (lastDay >= MAX_DAILY_REQUESTS) {
    throw new AppError(
      429,
      'DAILY_REQUEST_LIMIT',
      'Has hecho demasiadas peticiones hoy: vuelve a intentarlo mañana',
    );
  }
  try {
    const created = await LegacyRequest.create({
      itemId: item._id,
      studentId: ctx.userId,
      reason,
    });
    const [response] = await requestResponses([created.toObject<RequestDoc>()], false);
    return response;
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      throw conflict('ALREADY_REQUESTED', 'Ya has pedido este objeto');
    }
    throw error;
  }
}

/** Cancela una petición pendiente propia. */
export async function cancelRequest(ctx: LegacyContext, requestId: Types.ObjectId) {
  const result = await LegacyRequest.updateOne(
    { _id: requestId, studentId: ctx.userId, status: 'pending' },
    { $set: { status: 'cancelled', resolvedAt: ctx.now } },
  );
  if (result.modifiedCount !== 1) throw itemNotFound();
}

/**
 * Cola de espera de un objeto: primero quien no tiene ningún préstamo activo y, dentro de
 * cada grupo, por orden de petición (spec 002, L3).
 */
async function queueOf(itemId: Types.ObjectId) {
  const pending = await LegacyRequest.find({ itemId, status: 'pending' })
    .sort({ createdAt: 1, _id: 1 })
    .lean<RequestDoc[]>();
  const students = [...new Set(pending.map((r) => r.studentId.toString()))];
  const loans = await LegacyLoan.aggregate<{ _id: Types.ObjectId; count: number }>([
    {
      $match: {
        studentId: { $in: students.map((id) => new Types.ObjectId(id)) },
        kind: 'loan',
        returnedAt: { $exists: false },
      },
    },
    { $group: { _id: '$studentId', count: { $sum: 1 } } },
  ]);
  const active = new Map(loans.map((l) => [l._id.toString(), l.count]));
  const activeOf = (r: RequestDoc) => active.get(r.studentId.toString()) ?? 0;
  const sorted = [...pending].sort((a, b) => {
    const priority = Number(activeOf(a) > 0) - Number(activeOf(b) > 0);
    return priority !== 0 ? priority : a.createdAt.getTime() - b.createdAt.getTime();
  });
  return sorted.map((request, index) => ({
    request,
    position: index + 1,
    activeLoans: activeOf(request),
  }));
}

async function requestResponses(
  requests: readonly RequestDoc[],
  withNames: boolean,
  extra = new Map<string, { position: number; activeLoans: number }>(),
): Promise<LegacyRequestResponse[]> {
  const items = await LegacyItem.find(
    { _id: trusted({ $in: requests.map((r) => r.itemId) }) },
    { name: 1, kind: 1 },
  ).lean();
  const itemById = new Map(items.map((i) => [i._id.toString(), i]));
  const names = withNames
    ? await namesOf(requests.map((r) => r.studentId))
    : new Map<string, string>();
  // Puesto en la cola de cada petición pendiente que no venga ya calculado.
  const positions = new Map(extra);
  if (!withNames) {
    for (const itemId of new Set(
      requests.filter((r) => r.status === 'pending').map((r) => r.itemId.toString()),
    )) {
      for (const entry of await queueOf(new Types.ObjectId(itemId))) {
        positions.set(entry.request._id.toString(), entry);
      }
    }
  }
  return requests.map((r) => {
    const item = itemById.get(r.itemId.toString());
    const queue = positions.get(r._id.toString());
    return {
      id: r._id.toString(),
      item: { id: r.itemId.toString(), name: item?.name ?? '', kind: item?.kind ?? 'loan' },
      status: r.status,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
      position: r.status === 'pending' ? (queue?.position ?? null) : null,
      ...(withNames
        ? {
            activeLoans: queue?.activeLoans ?? 0,
            student: { id: r.studentId.toString(), name: names.get(r.studentId.toString()) ?? '' },
          }
        : {}),
    };
  });
}

/** Cola de un objeto, con nombres, para quien lo gestiona. */
export async function listItemRequests(ctx: LegacyContext, itemId: Types.ObjectId) {
  await loadManaged(ctx, itemId);
  const queue = await queueOf(itemId);
  return requestResponses(
    queue.map((q) => q.request),
    true,
    new Map(queue.map((q) => [q.request._id.toString(), q])),
  );
}

async function loanResponses(
  ctx: LegacyContext,
  loans: readonly LegacyLoanDoc[],
  withNames: boolean,
): Promise<LegacyLoanResponse[]> {
  const items = await LegacyItem.find(
    { _id: trusted({ $in: loans.map((l) => l.itemId) }) },
    { name: 1, kind: 1 },
  ).lean();
  const itemById = new Map(items.map((i) => [i._id.toString(), i]));
  const names = withNames
    ? await namesOf(loans.flatMap((l) => [l.studentId, l.handedBy]))
    : new Map<string, string>();
  const person = (id: Types.ObjectId) => ({
    id: id.toString(),
    name: names.get(id.toString()) ?? '',
  });
  return loans.map((loan) => {
    const item = itemById.get(loan.itemId.toString());
    return {
      id: loan._id.toString(),
      item: { id: loan.itemId.toString(), name: item?.name ?? '', kind: item?.kind ?? loan.kind },
      kind: loan.kind,
      handedAt: loan.handedAt.toISOString(),
      dueDate: loan.dueDate ?? null,
      overdue: isOverdue(loan, ctx.now),
      returnedAt: loan.returnedAt?.toISOString() ?? null,
      returnCondition: loan.returnCondition ?? null,
      note: loan.note ?? null,
      ...(withNames ? { student: person(loan.studentId), handedBy: person(loan.handedBy) } : {}),
    };
  });
}

/**
 * L4: entrega el objeto a una petición. Si no es la primera de la cola hace falta un motivo,
 * que queda en el historial. La actualización es condicional: si dos personas entregan a la
 * vez, la segunda recibe `INVALID_STATUS`.
 */
export async function handOver(ctx: LegacyContext, itemId: Types.ObjectId, body: HandoverBody) {
  const item = await loadManaged(ctx, itemId);
  if (item.status !== 'available') throw invalidStatus();
  const queue = await queueOf(item._id);
  const entry = queue.find((q) => q.request._id.equals(body.requestId));
  if (!entry) throw new AppError(404, 'REQUEST_NOT_FOUND', 'Esa petición no está pendiente');
  if (entry.position !== 1 && body.skipReason === undefined) {
    throw new AppError(
      400,
      'SKIP_REASON_REQUIRED',
      'Esta petición no es la primera de la cola: indica el motivo',
    );
  }
  const { studentId } = entry.request;
  assertCanReceive(await standingOf(studentId, ctx.now), item);

  const isLoan = item.kind === 'loan';
  const dueDate = isLoan ? (body.dueDate ?? defaultDueDate(ctx.now)) : undefined;
  if (dueDate !== undefined && dueDate < madridDate(ctx.now)) {
    throw new AppError(400, 'INVALID_DUE_DATE', 'La fecha de devolución ya ha pasado');
  }
  if (dueDate !== undefined && dueDate > addDays(madridDate(ctx.now), MAX_LOAN_DAYS)) {
    throw new AppError(400, 'INVALID_DUE_DATE', 'La devolución es como mucho dentro de un año');
  }
  const updated = await LegacyItem.findOneAndUpdate(
    { _id: item._id, status: 'available' },
    {
      $set: { status: isLoan ? 'lent' : 'given' },
      $push: { history: historyEntry(ctx, isLoan ? 'lent' : 'given', body.skipReason) },
    },
    { returnDocument: 'after' },
  ).lean<LegacyItemDoc>();
  if (!updated) throw invalidStatus();

  const loan = await LegacyLoan.create({
    itemId: item._id,
    studentId,
    kind: item.kind,
    handedBy: ctx.userId,
    handedAt: ctx.now,
    ...(dueDate === undefined ? {} : { dueDate }),
    ...(body.skipReason === undefined ? {} : { skipReason: body.skipReason }),
  });
  await LegacyRequest.updateOne(
    { _id: entry.request._id },
    { $set: { status: 'fulfilled', resolvedAt: ctx.now } },
  );
  // Una donación definitiva no vuelve: las demás peticiones ya no tienen objeto.
  if (!isLoan) await closePendingRequests(item._id, ctx.now);
  const [response] = await loanResponses(ctx, [loan.toObject<LegacyLoanDoc>()], true);
  return response;
}

/** L4: recoge un préstamo. En buen estado vuelve al catálogo; deteriorado, se retira. */
export async function returnLoan(ctx: LegacyContext, loanId: Types.ObjectId, body: ReturnLoanBody) {
  const loan = await LegacyLoan.findById(loanId).lean<LegacyLoanDoc>();
  if (loan?.kind !== 'loan') throw itemNotFound();
  const item = await loadManaged(ctx, loan.itemId);
  if (loan.returnedAt) throw invalidStatus();
  const ok = body.condition === 'ok';
  const updated = await LegacyItem.findOneAndUpdate(
    { _id: item._id, status: 'lent' },
    {
      $set: { status: ok ? 'available' : 'retired' },
      $push: { history: historyEntry(ctx, ok ? 'returned' : 'retired', body.note) },
    },
    { returnDocument: 'after' },
  ).lean<LegacyItemDoc>();
  if (!updated) throw invalidStatus();
  const returned = await LegacyLoan.findOneAndUpdate(
    { _id: loan._id, returnedAt: trusted({ $exists: false }) },
    {
      $set: {
        returnedAt: ctx.now,
        receivedBy: ctx.userId,
        returnCondition: body.condition,
        ...(body.note === undefined ? {} : { note: body.note }),
      },
    },
    { returnDocument: 'after' },
  ).lean<LegacyLoanDoc>();
  if (!returned) throw invalidStatus();
  if (!ok) await closePendingRequests(item._id, ctx.now);
  const [response] = await loanResponses(ctx, [returned], true);
  return response;
}

/** Préstamos activos o vencidos de todo el centro, para quien gestiona. */
export async function listLoans(ctx: LegacyContext, status: 'active' | 'overdue') {
  authorize(ctx.actor, { action: 'legacy:overview' });
  const filter: Record<string, unknown> = {
    kind: 'loan',
    returnedAt: trusted({ $exists: false }),
  };
  if (status === 'overdue') filter.dueDate = trusted({ $lt: madridDate(ctx.now) });
  const loans = await LegacyLoan.find(filter)
    .sort({ dueDate: 1, _id: 1 })
    .limit(500)
    .lean<LegacyLoanDoc[]>();
  return { items: await loanResponses(ctx, loans, true) };
}

/** Lo mío en Legado: propuestas, peticiones pendientes con su puesto y lo que he recibido. */
export async function myLegacy(ctx: LegacyContext) {
  const [items, requests, loans, standing] = await Promise.all([
    LegacyItem.find({ donorId: ctx.userId }).sort({ _id: -1 }).limit(100).lean<LegacyItemDoc[]>(),
    LegacyRequest.find({ studentId: ctx.userId, status: 'pending' })
      .sort({ _id: 1 })
      .lean<RequestDoc[]>(),
    LegacyLoan.find({ studentId: ctx.userId }).sort({ _id: -1 }).limit(100).lean<LegacyLoanDoc[]>(),
    standingOf(ctx.userId, ctx.now),
  ]);
  return {
    items: await toResponses(ctx, items),
    requests: await requestResponses(requests, false),
    loans: await loanResponses(ctx, loans, false),
    activeLoans: standing.activeLoans,
    maxActiveLoans: standing.maxActiveLoans,
    pendingRequests: standing.pendingRequests,
    maxPendingRequests: MAX_PENDING_REQUESTS,
    overdue: standing.overdue,
    remindReturns: shouldRemindReturns(loans, ctx.now),
  };
}

/** RF-L03: el profesorado ve todo lo de un alumno en Legado. */
export async function studentHistory(ctx: LegacyContext, studentId: Types.ObjectId) {
  authorize(ctx.actor, { action: 'legacy:seeNames' });
  const student = await User.findOne({ _id: studentId, role: 'student' }, { name: 1 }).lean();
  if (!student) throw itemNotFound();
  const [items, requests, loans] = await Promise.all([
    LegacyItem.find({ donorId: eq(studentId) })
      .sort({ _id: -1 })
      .lean<LegacyItemDoc[]>(),
    LegacyRequest.find({ studentId: eq(studentId) })
      .sort({ _id: -1 })
      .lean<RequestDoc[]>(),
    LegacyLoan.find({ studentId: eq(studentId) })
      .sort({ _id: -1 })
      .lean<LegacyLoanDoc[]>(),
  ]);
  const queues = new Map<string, { position: number; activeLoans: number }>();
  for (const itemId of new Set(
    requests.filter((r) => r.status === 'pending').map((r) => r.itemId.toString()),
  )) {
    for (const q of await queueOf(new Types.ObjectId(itemId))) {
      queues.set(q.request._id.toString(), q);
    }
  }
  return {
    student: { id: student._id.toString(), name: student.name },
    items: await toResponses(ctx, items),
    requests: await requestResponses(requests, true, queues),
    loans: await loanResponses(ctx, loans, true),
  };
}
