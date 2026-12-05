import { weekday } from '../../lib/dates.js';

export interface LectiveCalendar {
  startDate: string;
  endDate: string;
  nonLectiveDays: readonly { from: string; to: string }[];
}

/**
 * ¿Hay clase ese día? No la hay en fin de semana, fuera del curso ni en un día no lectivo.
 * Las fechas `YYYY-MM-DD` se comparan como texto: el orden alfabético es el cronológico.
 */
export function isLectiveDay(calendar: LectiveCalendar, date: string): boolean {
  const day = weekday(date);
  if (day === 0 || day === 6) return false;
  if (date < calendar.startDate || date > calendar.endDate) return false;
  return !calendar.nonLectiveDays.some((d) => d.from <= date && date <= d.to);
}

/** El día no lectivo en que cae la fecha, si hay alguno (para el aviso `NON_LECTIVE_DAY`). */
export function nonLectiveDayOn<T extends { from: string; to: string }>(
  days: readonly T[],
  date: string,
): T | undefined {
  return days.find((d) => d.from <= date && date <= d.to);
}
