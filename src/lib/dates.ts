/** Fecha de calendario `YYYY-MM-DD`, sin hora ni zona horaria. */
export const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** ¿Es una fecha `YYYY-MM-DD` que existe de verdad (no 2027-02-30)? */
export function isIsoDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [, y, m, d] = match.map(Number) as [number, number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** Día de la semana de una fecha `YYYY-MM-DD`: 0 domingo … 6 sábado. */
export function weekday(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Curso académico al que pertenece una fecha: de septiembre a agosto. */
export function academicYearOf(date: Date): string {
  const year = date.getUTCFullYear();
  const start = date.getUTCMonth() >= 8 ? year : year - 1;
  return `${String(start)}-${String(start + 1)}`;
}

/** Primer y último día que puede tener un curso académico (1 de septiembre a 31 de agosto). */
export function academicYearBounds(academicYear: string): { first: string; last: string } {
  const [start, end] = academicYear.split('-');
  return { first: `${String(start)}-09-01`, last: `${String(end)}-08-31` };
}

/** Suma (o resta) días a una fecha `YYYY-MM-DD`. */
export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Días entre dos fechas `YYYY-MM-DD` (0 si son la misma). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** Lunes de la semana ISO de una fecha `YYYY-MM-DD`. */
export function mondayOf(date: string): string {
  return addDays(date, -((weekday(date) + 6) % 7));
}

/** Semana ISO, por ejemplo `2026-W46`. La semana 1 es la que contiene el primer jueves. */
export function isoWeek(date: string): string {
  const thursday = addDays(mondayOf(date), 3);
  const year = Number(thursday.slice(0, 4));
  const week = Math.floor(daysBetween(`${String(year)}-01-01`, thursday) / 7) + 1;
  return `${String(year)}-W${String(week).padStart(2, '0')}`;
}

/** Fecha `YYYY-MM-DD` de un instante en la hora de España peninsular (la del centro). */
export function madridDate(instant: Date): string {
  return instant.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
}

/**
 * Fechas que admite lo que no va ligado a un curso (notas personales): desde el 1 de
 * septiembre del curso anterior hasta el 31 de agosto del siguiente, en hora de Madrid.
 * Así nadie guarda notas en el año 4026 pero se puede apuntar algo para el curso que viene.
 */
export function nearbyYearsBounds(now: Date): { first: string; last: string } {
  const start = Number(academicYearOf(new Date(`${madridDate(now)}T00:00:00Z`)).slice(0, 4));
  return {
    first: academicYearBounds(`${String(start - 1)}-${String(start)}`).first,
    last: academicYearBounds(`${String(start + 1)}-${String(start + 2)}`).last,
  };
}

/**
 * ¿Se puede crear algo en ese curso académico? Solo en el anterior, el actual y el
 * siguiente: así un curso del año 3026 no abre la puerta a entradas en 3026.
 */
export function nearbyAcademicYears(now: Date): string[] {
  const start = Number(nearbyYearsBounds(now).first.slice(0, 4));
  return [0, 1, 2].map((i) => `${String(start + i)}-${String(start + i + 1)}`);
}
