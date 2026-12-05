import type { OfficialCalendar } from './types.js';

/**
 * Calendario escolar 2026-2027 de la Comunitat Valenciana y fiestas locales de Villena.
 *
 * Revisado el 5 de diciembre de 2026. ANTES DE USARLO EN PRODUCCIÓN hay que contrastar cada
 * fecha con la resolución de la Conselleria publicada en el DOGV y con el calendario del
 * IES Hermanos Amorós. Pendiente:
 * - Los tres días que fija el Consejo Escolar Municipal de Villena (no se han encontrado
 *   publicados). Los añade la administración desde el panel como días del ámbito `local`.
 * - Las fiestas locales de Villena de 2027 (el DOGV suele publicarlas en noviembre o
 *   diciembre). San Vicente cae el 5 de abril de 2027, ya dentro de las vacaciones de Pascua.
 * Fuera del periodo lectivo o en fin de semana (no hace falta incluirlas): 1 de noviembre y
 * 6 de diciembre de 2026 (domingo), 1 de mayo de 2027 (sábado) y 24 de junio de 2027.
 */
const SCHOOL_CALENDAR = 'https://www.alicante.es/es/node/49285';
const VILLENA_2026 = 'https://dogv.gva.es/datos/2025/11/14/pdf/2025_46326_es.pdf';

export const OFFICIAL_2026_2027: OfficialCalendar = {
  academicYear: '2026-2027',
  startDate: '2026-09-09',
  endDate: '2027-06-18',
  reference: SCHOOL_CALENDAR,
  nonLectiveDays: [
    {
      from: '2026-09-10',
      to: '2026-09-10',
      name: {
        es: 'Fiesta local: día posterior a las Fiestas Patronales',
        ca: 'Festa local: dia posterior a les Festes Patronals',
        en: 'Local holiday: day after the patron saint festivities',
      },
      scope: 'local',
      reference: VILLENA_2026,
    },
    {
      from: '2026-10-09',
      to: '2026-10-09',
      name: {
        es: 'Día de la Comunitat Valenciana',
        ca: 'Dia de la Comunitat Valenciana',
        en: 'Valencian Community Day',
      },
      scope: 'regional',
      reference: SCHOOL_CALENDAR,
    },
    {
      from: '2026-10-12',
      to: '2026-10-12',
      name: {
        es: 'Fiesta Nacional de España',
        ca: "Festa Nacional d'Espanya",
        en: 'National Day of Spain',
      },
      scope: 'national',
      reference: SCHOOL_CALENDAR,
    },
    {
      from: '2026-12-08',
      to: '2026-12-08',
      name: {
        es: 'Inmaculada Concepción',
        ca: 'Immaculada Concepció',
        en: 'Immaculate Conception',
      },
      scope: 'national',
      reference: SCHOOL_CALENDAR,
    },
    {
      from: '2026-12-22',
      to: '2027-01-06',
      name: { es: 'Vacaciones de Navidad', ca: 'Vacances de Nadal', en: 'Christmas holidays' },
      scope: 'regional',
      reference: SCHOOL_CALENDAR,
    },
    {
      from: '2027-03-19',
      to: '2027-03-19',
      name: { es: 'San José', ca: 'Sant Josep', en: "Saint Joseph's Day" },
      scope: 'regional',
      reference: SCHOOL_CALENDAR,
    },
    {
      from: '2027-03-25',
      to: '2027-04-05',
      name: { es: 'Vacaciones de Pascua', ca: 'Vacances de Pasqua', en: 'Easter holidays' },
      scope: 'regional',
      reference: SCHOOL_CALENDAR,
    },
  ],
};
