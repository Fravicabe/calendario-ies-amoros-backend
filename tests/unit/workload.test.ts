import { describe, expect, it } from 'vitest';
import {
  isoWeek,
  madridDate,
  mondayOf,
  nearbyAcademicYears,
  nearbyYearsBounds,
} from '../../src/lib/dates.js';
import { lectiveDayChecker, nonLectiveWarning } from '../../src/modules/workload/service.js';

describe('semanas ISO', () => {
  it('el lunes de la semana', () => {
    expect(mondayOf('2026-11-16')).toBe('2026-11-16');
    expect(mondayOf('2026-11-22')).toBe('2026-11-16');
    expect(mondayOf('2031-01-01')).toBe('2030-12-30');
  });

  it('numera las semanas como ISO 8601, también al cambiar de año', () => {
    expect(isoWeek('2026-11-16')).toBe('2026-W47');
    expect(isoWeek('2026-12-31')).toBe('2026-W53');
    expect(isoWeek('2027-01-01')).toBe('2026-W53');
    expect(isoWeek('2027-01-04')).toBe('2027-W01');
    expect(isoWeek('2030-12-30')).toBe('2031-W01');
    expect(isoWeek('2024-12-30')).toBe('2025-W01');
    expect(isoWeek('2026-01-01')).toBe('2026-W01');
  });
});

describe('días lectivos', () => {
  const calendar = {
    startDate: '2026-09-09',
    endDate: '2027-06-18',
    nonLectiveDays: [{ from: '2026-12-22', to: '2027-01-06', name: 'Navidad' }],
  };

  it('sin calendario escolar, de lunes a viernes', () => {
    const isLective = lectiveDayChecker(null);
    expect(isLective('2026-11-16')).toBe(true);
    expect(isLective('2026-11-21')).toBe(false);
    expect(nonLectiveWarning(null, '2026-11-16')).toBeNull();
    expect(nonLectiveWarning(null, '2026-11-22')).toEqual({
      date: '2026-11-22',
      reason: 'weekend',
    });
  });

  it('con calendario: festivos, vacaciones y días fuera del curso', () => {
    const isLective = lectiveDayChecker(calendar);
    expect(isLective('2026-12-23')).toBe(false);
    expect(isLective('2026-09-08')).toBe(false);
    expect(nonLectiveWarning(calendar, '2026-12-23')).toEqual({
      date: '2026-12-23',
      reason: 'holiday',
      name: 'Navidad',
    });
    expect(nonLectiveWarning(calendar, '2027-06-21')).toEqual({
      date: '2027-06-21',
      reason: 'no_classes',
    });
    expect(nonLectiveWarning(calendar, '2027-01-07')).toBeNull();
  });
});

describe('fecha en hora de España', () => {
  it.each([
    ['2026-12-06T22:59:00Z', '2026-12-06'],
    ['2026-12-06T23:30:00Z', '2026-12-07'],
    ['2027-06-30T22:30:00Z', '2027-07-01'],
    ['2027-06-30T21:30:00Z', '2027-06-30'],
  ])('%s es el %s en Villena', (instant, expected) => {
    expect(madridDate(new Date(instant))).toBe(expected);
  });
});

describe('fechas cercanas (notas personales)', () => {
  it('del curso anterior al siguiente, cambiando de curso el 1 de septiembre en Madrid', () => {
    expect(nearbyYearsBounds(new Date('2026-11-16T09:00:00Z'))).toEqual({
      first: '2025-09-01',
      last: '2028-08-31',
    });
    // 31 de agosto a las 23:30 UTC ya es 1 de septiembre en Madrid.
    expect(nearbyYearsBounds(new Date('2026-08-31T23:30:00Z'))).toEqual({
      first: '2025-09-01',
      last: '2028-08-31',
    });
    expect(nearbyYearsBounds(new Date('2026-08-31T12:00:00Z'))).toEqual({
      first: '2024-09-01',
      last: '2027-08-31',
    });
  });
  it('los cursos académicos en los que se puede crear algo', () => {
    expect(nearbyAcademicYears(new Date('2026-11-16T09:00:00Z'))).toEqual([
      '2025-2026',
      '2026-2027',
      '2027-2028',
    ]);
  });
});
