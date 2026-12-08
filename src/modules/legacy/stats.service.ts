import { trusted } from 'mongoose';
import { authorize } from '../../authz/index.js';
import { addDays, madridDate } from '../../lib/dates.js';
import { eq } from '../../lib/mongo.js';
import { Subject } from '../subjects/model.js';
import { activeYears, subjectKeyOf, type LegacyContext } from './items.service.js';
import { LegacyItem, LegacyLoan } from './model.js';

/** Objetos que pasaron la aprobación: los que cuentan como donados. */
const DONATED_STATUSES = ['available', 'lent', 'given', 'retired'] as const;

/**
 * L5: objetos disponibles de las asignaturas de un curso, para el aviso discreto del
 * calendario («Hay 2 libros de IPE II disponibles»). Solo cifras, sin nombres.
 */
export async function availableSummary(ctx: LegacyContext, courseId: string) {
  authorize(ctx.actor, { action: 'calendar:read', courseId: courseId.toLowerCase() });
  const subjects = await Subject.find(
    { courseIds: eq(courseId), academicYear: trusted({ $in: activeYears(ctx.now) }) },
    { name: 1 },
  ).lean();
  const names = new Map(subjects.map((s) => [subjectKeyOf(s.name), s.name]));
  if (names.size === 0) return { items: [] };
  const counts = await LegacyItem.aggregate<{ _id: string; count: number }>([
    { $match: { status: 'available', subjectKey: { $in: [...names.keys()] } } },
    { $group: { _id: '$subjectKey', count: { $sum: 1 } } },
  ]);
  return {
    items: counts
      .map((c) => ({ subjectName: names.get(c._id) ?? c._id, count: c.count }))
      .sort((a, b) => b.count - a.count || a.subjectName.localeCompare(b.subjectName, 'es')),
  };
}

/** RF-L04: cifras para el centro y para el plan de digitalización. */
export async function legacyStats(ctx: LegacyContext) {
  authorize(ctx.actor, { action: 'legacy:overview' });
  const today = madridDate(ctx.now);
  const [byStatus, loans, savings] = await Promise.all([
    LegacyItem.aggregate<{ _id: string; count: number }>([
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    LegacyLoan.aggregate<{ _id: null; handedOver: number; active: number; overdue: number }>([
      {
        $group: {
          _id: null,
          handedOver: { $sum: 1 },
          active: {
            $sum: {
              $cond: [{ $and: [{ $eq: ['$kind', 'loan'] }, { $not: ['$returnedAt'] }] }, 1, 0],
            },
          },
          overdue: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: ['$kind', 'loan'] },
                    { $not: ['$returnedAt'] },
                    { $lt: ['$dueDate', today] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    // Ahorro estimado: el valor del objeto cada vez que se entrega a alguien.
    LegacyLoan.aggregate<{ _id: null; cents: number }>([
      { $lookup: { from: 'legacyitems', localField: 'itemId', foreignField: '_id', as: 'item' } },
      { $unwind: '$item' },
      { $group: { _id: null, cents: { $sum: { $ifNull: ['$item.estimatedValueCents', 0] } } } },
    ]),
  ]);
  const count = (status: string) => byStatus.find((s) => s._id === status)?.count ?? 0;
  return {
    donated: DONATED_STATUSES.reduce((sum, status) => sum + count(status), 0),
    available: count('available'),
    pendingApproval: count('proposed'),
    handedOver: loans[0]?.handedOver ?? 0,
    activeLoans: loans[0]?.active ?? 0,
    overdueLoans: loans[0]?.overdue ?? 0,
    savingsCents: savings[0]?.cents ?? 0,
  };
}

/** Cuántas promociones salen en el ranking (RF-L06). */
export const RANKING_SIZE = 3;

/**
 * RF-L06: las promociones que más han donado. Solo las primeras posiciones: nunca las
 * últimas ni las que no han donado nada, para no señalar a nadie.
 */
export async function ranking() {
  const top = await LegacyItem.aggregate<{
    _id: { courseName: string; academicYear: string };
    count: number;
  }>([
    // Sin promoción (registrado sin donante) no cuenta para ninguna.
    { $match: { status: { $in: [...DONATED_STATUSES] }, promotion: { $type: 'object' } } },
    {
      $group: {
        _id: { courseName: '$promotion.courseName', academicYear: '$promotion.academicYear' },
        count: { $sum: 1 },
      },
    },
    { $sort: { count: -1, '_id.academicYear': -1, '_id.courseName': 1 } },
    { $limit: RANKING_SIZE },
  ]);
  return {
    items: top.map((t, index) => ({
      position: index + 1,
      courseName: t._id.courseName,
      academicYear: t._id.academicYear,
      donated: t.count,
    })),
  };
}

/** Días antes de la devolución en los que se recuerda (RF-L05). */
export const REMIND_DAYS_BEFORE = 30;

/**
 * RF-L05 sin correo: se recuerda dentro de la aplicación en los 30 días antes de la
 * devolución (desde el 31 de mayo si vence el 30 de junio) y siempre que haya algo vencido.
 */
export function shouldRemindReturns(
  loans: readonly { kind: string; dueDate?: string | null; returnedAt?: Date | null }[],
  now: Date,
): boolean {
  const today = madridDate(now);
  return loans.some(
    (loan) =>
      loan.kind === 'loan' &&
      !loan.returnedAt &&
      typeof loan.dueDate === 'string' &&
      today >= addDays(loan.dueDate, -REMIND_DAYS_BEFORE),
  );
}
