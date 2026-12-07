import { describe, expect, it } from 'vitest';
import { addDays, daysBetween } from '../../src/lib/dates.js';
import {
  calendarQuery,
  createEntryBody,
  searchQuery,
  updateEntryBody,
} from '../../src/modules/entries/schemas.js';
import { accentInsensitivePattern } from '../../src/modules/entries/service.js';

const ID = '665f1c2a9b1e8a0012345678';

describe('fechas', () => {
  it('suma días cruzando meses, años y febrero', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('cuenta días entre fechas, también con cambio de hora', () => {
    expect(daysBetween('2026-11-01', '2026-11-01')).toBe(0);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-09-01', '2026-12-01')).toBe(91);
  });
});

describe('esquemas de entradas', () => {
  const base = { type: 'exam', title: 'Examen', date: '2026-11-17', courseId: ID, subjectId: ID };

  it('acepta una entrada correcta y limpia espacios del título', () => {
    const parsed = createEntryBody.parse({ ...base, title: '  Examen  ', time: '23:59' });
    expect(parsed.title).toBe('Examen');
  });

  it('rechaza fechas imposibles, horas mal escritas, campos extra y finales anteriores', () => {
    for (const bad of [
      { ...base, date: '2026-02-30' },
      { ...base, time: '24:00' },
      { ...base, time: '9:30' },
      { ...base, authorId: ID },
      { ...base, endDate: '2026-11-16' },
      { ...base, title: 'x'.repeat(121) },
      { ...base, description: 'x'.repeat(2001) },
      { ...base, courseId: { $ne: null } },
    ]) {
      expect(createEntryBody.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it('editar exige algún cambio y no deja cambiar tipo, curso ni asignatura', () => {
    expect(updateEntryBody.safeParse({}).success).toBe(false);
    expect(updateEntryBody.safeParse({ time: null }).success).toBe(true);
    for (const field of ['type', 'courseId', 'subjectId', 'hidden']) {
      expect(updateEntryBody.safeParse({ [field]: 'x' }).success).toBe(false);
    }
  });

  it('el enlace solo admite https, sin credenciales ni espacios, y se puede quitar', () => {
    const ok = 'https://aules.edu.gva.es/fp/mod/assign/view.php?id=123';
    expect(createEntryBody.parse({ ...base, link: `  ${ok} ` }).link).toBe(ok);
    for (const link of [
      'javascript:alert(1)',
      'http://aules.edu.gva.es/',
      'data:text/html,hola',
      'https://usuario:clave@aules.edu.gva.es/',
      'https://aules.edu.gva.es/a b',
      'no es un enlace',
      `https://aules.edu.gva.es/${'a'.repeat(500)}`,
    ]) {
      expect(createEntryBody.safeParse({ ...base, link }).success, link).toBe(false);
    }
    expect(updateEntryBody.parse({ link: null })).toEqual({ link: null });
  });

  it('el rango del calendario va de menor a mayor', () => {
    expect(calendarQuery.safeParse({ from: '2026-11-01', to: '2026-11-30' }).success).toBe(true);
    expect(calendarQuery.safeParse({ from: '2026-11-30', to: '2026-11-01' }).success).toBe(false);
  });
});

describe('búsqueda por título', () => {
  const matches = (q: string, title: string) =>
    new RegExp(accentInsensitivePattern(q), 'iu').test(title);

  it('no distingue tildes, diéresis, eñes ni mayúsculas', () => {
    expect(matches('examen', 'EXÁMEN final')).toBe(true);
    expect(matches('Exámen', 'examen')).toBe(true);
    expect(matches('pinguino', 'Pingüino')).toBe(true);
    expect(matches('ano', 'Año nuevo')).toBe(true);
    expect(matches('valencia', 'Comunitat Valènciana')).toBe(true);
    expect(matches('examen', 'Entrega')).toBe(false);
  });

  it('escapa los símbolos de expresiones regulares', () => {
    expect(matches('a.b', 'axb')).toBe(false);
    expect(matches('a.b', 'a.b')).toBe(true);
    expect(matches('(1+1)*2', 'Cuenta (1+1)*2')).toBe(true);
    expect(matches('.*', 'cualquier cosa')).toBe(false);
    expect(matches('[a-z]', 'b')).toBe(false);
    expect(matches('c:\\ruta$', 'c:\\ruta$')).toBe(true);
  });

  it('el texto va de 2 a 60 caracteres, sin espacios a los lados', () => {
    expect(searchQuery.parse({ q: '  tema 3 ' })).toEqual({ q: 'tema 3' });
    expect(searchQuery.safeParse({ q: ' a ' }).success).toBe(false);
    expect(searchQuery.safeParse({ q: 'x'.repeat(61) }).success).toBe(false);
    expect(searchQuery.safeParse({ q: 'tema', courseId: 'no-es-un-id' }).success).toBe(false);
  });
});
