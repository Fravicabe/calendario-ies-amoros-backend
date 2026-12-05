import { OFFICIAL_2026_2027 } from './2026-2027.js';
import type { OfficialCalendar } from './types.js';

/** Calendarios oficiales precargados, por curso académico. Se añade uno nuevo cada año. */
export const OFFICIAL_CALENDARS: ReadonlyMap<string, OfficialCalendar> = new Map(
  [OFFICIAL_2026_2027].map((c) => [c.academicYear, c]),
);

export type { OfficialCalendar, OfficialDay } from './types.js';
