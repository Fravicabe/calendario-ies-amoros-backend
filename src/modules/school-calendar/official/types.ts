import type { Scope } from '../model.js';

export interface OfficialDay {
  from: string;
  to: string;
  name: { es: string; ca: string; en: string };
  scope: Scope;
  /** Enlace a la fuente oficial o, si aún no está a mano, a la publicación que la recoge. */
  reference: string;
}

export interface OfficialCalendar {
  academicYear: string;
  /** Primer y último día lectivo de los ciclos formativos de grado medio y superior. */
  startDate: string;
  endDate: string;
  reference: string;
  nonLectiveDays: OfficialDay[];
}
