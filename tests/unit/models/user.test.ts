import { describe, expect, it } from 'vitest';
import { invalidFields } from '../../helpers/validation.js';
import { User } from '../../../src/modules/users/model.js';

const base = { name: 'Alumna Inventada', role: 'student' as const };

describe('User', () => {
  it('acepta un alumno con correo @alu.edu.gva.es y lo guarda en minúsculas', async () => {
    const user = new User({ ...base, email: '  Alumna.Inventada@ALU.edu.gva.es ' });
    expect(await invalidFields(user)).toEqual([]);
    expect(user.email).toBe('alumna.inventada@alu.edu.gva.es');
    expect(user.status).toBe('invited');
    expect(user.locale).toBe('es');
  });

  it('rechaza un alumno con correo de profesorado o externo', async () => {
    expect(await invalidFields(new User({ ...base, email: 'x@edu.gva.es' }))).toContain('email');
    expect(await invalidFields(new User({ ...base, email: 'x@gmail.com' }))).toContain('email');
  });

  it('exige @edu.gva.es al profesorado', async () => {
    const role = 'teacher';
    expect(await invalidFields(new User({ ...base, role, email: 'profe@edu.gva.es' }))).toEqual([]);
    expect(
      await invalidFields(new User({ ...base, role, email: 'profe@alu.edu.gva.es' })),
    ).toContain('email');
  });

  it('la administración puede ser del personal o de alumnado (la primera cuenta), nunca externa', async () => {
    const role = 'admin';
    for (const email of ['jefatura@edu.gva.es', 'alumno.mantiene@alu.edu.gva.es']) {
      expect(await invalidFields(new User({ ...base, role, email }))).toEqual([]);
    }
    expect(await invalidFields(new User({ ...base, role, email: 'x@gmail.com' }))).toContain(
      'email',
    );
  });

  it('rechaza correos con caracteres raros antes del dominio', async () => {
    const email = 'a b<script>@alu.edu.gva.es';
    expect(await invalidFields(new User({ ...base, email }))).toContain('email');
  });

  it('rechaza un rol inexistente (tutor y delegado se derivan de los cursos)', async () => {
    const user = new User({ ...base, role: 'tutor', email: 'x@edu.gva.es' });
    expect(await invalidFields(user)).toContain('role');
  });

  it('un usuario activo necesita contraseña', async () => {
    const user = new User({ ...base, email: 'x@alu.edu.gva.es', status: 'active' });
    expect(await invalidFields(user)).toContain('passwordHash');
    user.passwordHash = '$argon2id$v=19$hash-inventado';
    expect(await invalidFields(user)).toEqual([]);
  });

  it('nunca serializa el hash de la contraseña ni el del enlace iCal', () => {
    const user = new User({
      ...base,
      email: 'x@alu.edu.gva.es',
      passwordHash: 'hash-secreto',
      icalTokenHash: 'otro-hash-secreto',
    });
    const json = JSON.stringify(user);
    expect(json).not.toContain('hash-secreto');
    expect(json).not.toContain('__v');
  });

  it('limita la longitud del nombre', async () => {
    const user = new User({ ...base, email: 'x@alu.edu.gva.es', name: 'a'.repeat(101) });
    expect(await invalidFields(user)).toContain('name');
  });
});
