import { describe, expect, it } from 'vitest';
import { mapWithLimit } from '../../src/lib/concurrency.js';
import { isInstitutionalEmail, STUDENT_EMAIL_DOMAIN } from '../../src/lib/validators.js';
import { admitStudentsBody, MAX_ADMISSION_EMAILS } from '../../src/modules/enrollments/schemas.js';
import { nameFromEmail } from '../../src/modules/enrollments/service.js';

// Solo datos inventados.
describe('nombre provisional a partir del correo', () => {
  it.each([
    ['ana.garcia@alu.edu.gva.es', 'Ana Garcia'],
    ['jperez3@alu.edu.gva.es', 'Jperez'],
    ['maria_lopez-ruiz@alu.edu.gva.es', 'Maria Lopez Ruiz'],
    ['12345@alu.edu.gva.es', '12345'],
  ])('%s → %s', (email, name) => {
    expect(nameFromEmail(email)).toBe(name);
  });
});

describe('correo institucional', () => {
  it.each([
    ['ana.garcia@alu.edu.gva.es', true],
    ['ana.garcia@edu.gva.es', false],
    ['@alu.edu.gva.es', false],
    ['ana garcia@alu.edu.gva.es', false],
    ['ana@alu.edu.gva.es.evil.com', false],
    [`${'a'.repeat(250)}@alu.edu.gva.es`, false],
  ])('%s → %s', (email, valid) => {
    expect(isInstitutionalEmail(email, STUDENT_EMAIL_DOMAIN)).toBe(valid);
  });
});

describe('admisión: cuerpo de la petición', () => {
  it('admite de 1 a 100 correos e idioma por defecto es', () => {
    expect(admitStudentsBody.parse({ emails: ['x'] })).toEqual({ emails: ['x'], locale: 'es' });
    expect(admitStudentsBody.safeParse({ emails: [] }).success).toBe(false);
    const many = Array.from({ length: MAX_ADMISSION_EMAILS + 1 }, () => 'x');
    expect(admitStudentsBody.safeParse({ emails: many }).success).toBe(false);
    expect(admitStudentsBody.safeParse({ emails: [{ $ne: null }] }).success).toBe(false);
  });
});

describe('tareas con concurrencia limitada', () => {
  it('conserva el orden y nunca pasa del límite', async () => {
    let running = 0;
    let peak = 0;
    const result = await mapWithLimit([5, 1, 4, 2, 3], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, n));
      running -= 1;
      return n * 10;
    });
    expect(result).toEqual([50, 10, 40, 20, 30]);
    expect(peak).toBe(2);
  });

  it('con una lista vacía no hace nada', async () => {
    expect(await mapWithLimit([], 5, () => Promise.resolve(1))).toEqual([]);
  });
});
