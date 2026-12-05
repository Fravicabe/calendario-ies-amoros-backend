import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { invalidFields } from '../../helpers/validation.js';
import { isAcademicYear } from '../../../src/lib/validators.js';
import { Course } from '../../../src/modules/courses/model.js';
import { DEFAULT_SETTINGS, Settings } from '../../../src/modules/settings/model.js';
import { Subject } from '../../../src/modules/subjects/model.js';

describe('isAcademicYear', () => {
  it('acepta dos años consecutivos y rechaza el resto', () => {
    expect(isAcademicYear('2026-2027')).toBe(true);
    expect(isAcademicYear('2026-2028')).toBe(false);
    expect(isAcademicYear('2026/2027')).toBe(false);
    expect(isAcademicYear('26-27')).toBe(false);
  });
});

describe('Course', () => {
  const base = { name: '1º DAW', cycle: 'DAW', level: 'superior', academicYear: '2026-2027' };

  it('acepta un curso válido y no archivado por defecto', async () => {
    const course = new Course(base);
    expect(await invalidFields(course)).toEqual([]);
    expect(course.archived).toBe(false);
  });

  it('rechaza un curso académico mal escrito y un nivel inexistente', async () => {
    expect(await invalidFields(new Course({ ...base, academicYear: '2026-2030' }))).toContain(
      'academicYear',
    );
    expect(await invalidFields(new Course({ ...base, level: 'bachillerato' }))).toContain('level');
  });

  it('delegado y subdelegado no pueden ser la misma persona', async () => {
    const id = new Types.ObjectId();
    const course = new Course({ ...base, delegateId: id, subdelegateId: id });
    expect(await invalidFields(course)).toContain('subdelegateId');
    course.subdelegateId = new Types.ObjectId();
    expect(await invalidFields(course)).toEqual([]);
  });
});

describe('Subject', () => {
  it('una asignatura común puede estar en varios cursos', async () => {
    const subject = new Subject({
      name: 'IPE II',
      academicYear: '2026-2027',
      courseIds: [new Types.ObjectId(), new Types.ObjectId()],
    });
    expect(await invalidFields(subject)).toEqual([]);
    expect(subject.courseIds).toHaveLength(2);
    expect(subject.teacherIds).toHaveLength(0);
  });
});

describe('Settings', () => {
  it('usa los límites por defecto de la especificación', async () => {
    const settings = new Settings();
    expect(await invalidFields(settings)).toEqual([]);
    expect(settings.toObject()).toMatchObject(DEFAULT_SETTINGS);
    expect(settings.key).toBe('global');
  });

  it('rechaza límites fuera de rango o con decimales', async () => {
    expect(await invalidFields(new Settings({ maxExamsPerWeek: 0 }))).toContain('maxExamsPerWeek');
    expect(await invalidFields(new Settings({ maxExamsPerDay: 1.5 }))).toContain('maxExamsPerDay');
    expect(await invalidFields(new Settings({ maxActiveLoans: 99 }))).toContain('maxActiveLoans');
  });

  it('solo existe el documento global', async () => {
    expect(await invalidFields(new Settings({ key: 'otro' }))).toContain('key');
  });
});
