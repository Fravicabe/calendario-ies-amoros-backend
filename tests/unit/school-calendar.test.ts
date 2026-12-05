import { describe, expect, it } from 'vitest';
import { academicYearBounds, academicYearOf, isIsoDate, weekday } from '../../src/lib/dates.js';
import { isLectiveDay, nonLectiveDayOn } from '../../src/modules/school-calendar/lective.js';
import { OFFICIAL_CALENDARS } from '../../src/modules/school-calendar/official/index.js';
import { replaceSchoolCalendarBody } from '../../src/modules/school-calendar/schemas.js';

describe('fechas', () => {
  it.each([
    ['2026-10-09', true],
    ['2028-02-29', true],
    ['2027-02-29', false],
    ['2026-13-01', false],
    ['2026-1-01', false],
    ['09/10/2026', false],
  ])('%s es una fecha válida: %s', (value, valid) => {
    expect(isIsoDate(value)).toBe(valid);
  });

  it('día de la semana sin depender de la zona horaria', () => {
    expect(weekday('2026-10-09')).toBe(5); // viernes
    expect(weekday('2026-10-11')).toBe(0); // domingo
  });

  it('el curso académico va de septiembre a agosto', () => {
    expect(academicYearOf(new Date('2026-12-05T12:00:00Z'))).toBe('2026-2027');
    expect(academicYearOf(new Date('2027-06-18T12:00:00Z'))).toBe('2026-2027');
    expect(academicYearOf(new Date('2027-09-01T12:00:00Z'))).toBe('2027-2028');
    expect(academicYearBounds('2026-2027')).toEqual({ first: '2026-09-01', last: '2027-08-31' });
  });
});

describe('días lectivos', () => {
  const calendar = {
    startDate: '2026-09-09',
    endDate: '2027-06-18',
    nonLectiveDays: [
      { from: '2026-10-12', to: '2026-10-12' },
      { from: '2026-12-22', to: '2027-01-06' },
    ],
  };

  it.each([
    ['2026-09-09', true, 'primer día de clase'],
    ['2026-09-08', false, 'antes de empezar'],
    ['2027-06-21', false, 'después de terminar'],
    ['2026-10-10', false, 'sábado'],
    ['2026-10-12', false, 'festivo'],
    ['2026-12-22', false, 'primer día de vacaciones'],
    ['2027-01-06', false, 'último día de vacaciones'],
    ['2027-01-07', true, 'vuelta a clase'],
  ])('%s → %s (%s)', (date, lective) => {
    expect(isLectiveDay(calendar, date)).toBe(lective);
  });

  it('encuentra el día no lectivo en que cae una fecha', () => {
    expect(nonLectiveDayOn(calendar.nonLectiveDays, '2026-12-25')?.from).toBe('2026-12-22');
    expect(nonLectiveDayOn(calendar.nonLectiveDays, '2026-12-21')).toBeUndefined();
  });
});

describe('calendarios oficiales precargados', () => {
  for (const [year, official] of OFFICIAL_CALENDARS) {
    describe(year, () => {
      it('cumple las mismas reglas que un calendario introducido a mano', () => {
        const { academicYear: _year, reference: _ref, ...content } = official;
        expect(replaceSchoolCalendarBody.safeParse(content).success).toBe(true);
      });

      it('todas las fechas son del año académico, van en orden y tienen fuente', () => {
        const { first, last } = academicYearBounds(year);
        for (const day of official.nonLectiveDays) {
          expect(day.from >= first && day.to <= last).toBe(true);
          expect(day.from <= day.to).toBe(true);
          expect(day.reference).toMatch(/^https:\/\//);
          expect(day.name.es && day.name.ca && day.name.en).toBeTruthy();
        }
        const froms = official.nonLectiveDays.map((d) => d.from);
        expect(froms).toEqual([...froms].sort());
      });

      it('empieza y termina en día de diario', () => {
        expect([1, 2, 3, 4, 5]).toContain(weekday(official.startDate));
        expect([1, 2, 3, 4, 5]).toContain(weekday(official.endDate));
      });
    });
  }

  it('2026-2027: del 9 de septiembre al 18 de junio, con Navidad y Pascua', () => {
    const official = OFFICIAL_CALENDARS.get('2026-2027');
    if (!official) throw new Error('Falta el calendario 2026-2027');
    expect(official).toMatchObject({ startDate: '2026-09-09', endDate: '2027-06-18' });
    expect(isLectiveDay(official, '2026-12-23')).toBe(false);
    expect(isLectiveDay(official, '2027-03-31')).toBe(false);
    expect(isLectiveDay(official, '2027-04-06')).toBe(true);
  });
});

describe('cuerpo del calendario escolar', () => {
  const base = { startDate: '2026-09-09', endDate: '2027-06-18', nonLectiveDays: [] };
  const day = { from: '2026-10-09', name: { es: 'Fiesta' }, scope: 'regional' };

  it('un día suelto vale sin `to` y es manual por defecto', () => {
    const parsed = replaceSchoolCalendarBody.parse({ ...base, nonLectiveDays: [day] });
    expect(parsed.nonLectiveDays[0]).toMatchObject({ source: 'manual' });
  });

  it.each([
    ['fin antes del inicio', { ...base, endDate: '2026-09-01' }],
    ['periodo al revés', { ...base, nonLectiveDays: [{ ...day, to: '2026-10-01' }] }],
    ['fecha inexistente', { ...base, startDate: '2026-02-30' }],
    ['sin nombre en castellano', { ...base, nonLectiveDays: [{ ...day, name: { ca: 'Festa' } }] }],
    ['ámbito desconocido', { ...base, nonLectiveDays: [{ ...day, scope: 'galáctico' }] }],
    [
      'enlace que no es https',
      { ...base, nonLectiveDays: [{ ...day, reference: 'javascript:alert(1)' }] },
    ],
  ])('rechaza: %s', (_c, body) => {
    expect(replaceSchoolCalendarBody.safeParse(body).success).toBe(false);
  });
});
