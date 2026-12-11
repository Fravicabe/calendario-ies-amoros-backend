import { nearbyAcademicYears } from './dates.js';
import { AppError } from './errors.js';

/** Reloj inyectable: los tests lo fijan para no caducar. */
export interface ClockDeps {
  clock?: () => Date;
}

export const systemClock = () => new Date();

/**
 * Corta con 400 `OUT_OF_RANGE` si el curso académico no es el anterior, el actual o el
 * siguiente. Solo al crear: consultar cursos antiguos sigue siendo posible.
 */
export function assertNearbyAcademicYear(academicYear: string, now: Date): void {
  const allowed = nearbyAcademicYears(now);
  if (!allowed.includes(academicYear)) {
    throw new AppError(
      400,
      'OUT_OF_RANGE',
      `El curso académico debe estar entre ${String(allowed[0])} y ${String(allowed[2])}`,
    );
  }
}
