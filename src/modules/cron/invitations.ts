import { trusted } from 'mongoose';
import { Invitation } from '../auth/invitation.model.js';
import { createInvitation, type InvitationDeps } from '../auth/invitation.service.js';
import { User } from '../users/model.js';

/** Máximo de correos por ejecución: Gmail limita el envío diario y la función dura segundos. */
export const RETRY_BATCH_SIZE = 50;
/** Tras tantos fallos seguidos se deja de insistir: el profesor puede copiar el enlace o reenviar. */
export const MAX_SEND_FAILURES = 3;
/** Si fallan tantos envíos seguidos, el problema es del servidor de correo: se corta la ejecución. */
const MAX_CONSECUTIVE_FAILURES = 3;

export interface RetryReport {
  /** Invitaciones fallidas que cumplían las condiciones. */
  candidates: number;
  sent: number;
  failed: number;
  /** Se cortó antes de terminar por fallos seguidos. */
  aborted: boolean;
}

/**
 * Reintenta las invitaciones cuyo correo falló (p. ej. por el límite diario de Gmail).
 * El token solo se guarda en hash, así que no se puede reenviar el mismo: se crea una
 * invitación nueva para la misma cuenta. La anterior no se anula (puede que el profesor ya
 * le diera su enlace al alumno); como son de un solo uso y la cuenta solo se activa una vez,
 * el primer enlace que se use deja inservibles los demás.
 * Solo se reintenta lo que sigue pendiente: cuenta aún invitada y enlace sin caducar.
 */
export async function retryFailedInvitations(deps: InvitationDeps): Promise<RetryReport> {
  const now = (deps.now ?? (() => new Date()))();
  const failed = await Invitation.find({
    sentAt: null,
    usedAt: null,
    retriedAt: null,
    expiresAt: trusted({ $gt: now }),
    sendFailures: trusted({ $gte: 1, $lt: MAX_SEND_FAILURES }),
  })
    .sort({ createdAt: 1 })
    .limit(RETRY_BATCH_SIZE);

  const report: RetryReport = { candidates: failed.length, sent: 0, failed: 0, aborted: false };
  let consecutive = 0;
  for (const old of failed) {
    const user = await User.findOne({ _id: old.userId, status: 'invited' });
    // Se marca igualmente: la cuenta ya no está pendiente y no hay nada que reintentar.
    old.retriedAt = now;
    await old.save();
    if (!user) continue;

    const result = await createInvitation(user, old.createdBy, deps, {
      skipLimit: true,
      previousFailures: old.sendFailures,
    });
    if (result.sent) {
      report.sent += 1;
      consecutive = 0;
    } else {
      report.failed += 1;
      consecutive += 1;
      if (consecutive >= MAX_CONSECUTIVE_FAILURES) {
        report.aborted = true;
        break;
      }
    }
  }
  return report;
}
