import { describe, expect, it } from 'vitest';
import { invitationEmail } from '../../../src/modules/auth/invitation-email.js';

const LINK = 'https://calendario.example.test/activar#token-inventado';
const EXPIRES = new Date('2026-12-14T17:30:00Z'); // 18:30 en Madrid

describe('correo de invitación', () => {
  it.each([
    ['es', /Activa tu cuenta/, /Hola, Ana Inventada:/, /14 de diciembre de 2026/],
    ['ca-valencia', /Activa el teu compte/, /Hola, Ana Inventada:/, /desembre/],
    ['en', /Activate your/, /Hi Ana Inventada,/, /14 December 2026/],
  ] as const)(
    'en %s: asunto, saludo, enlace y fecha en hora de Madrid',
    (locale, subject, greeting, date) => {
      const mail = invitationEmail(
        { name: 'Ana Inventada', email: 'ana.inventada@alu.edu.gva.es', locale },
        LINK,
        EXPIRES,
      );
      expect(mail.to).toBe('ana.inventada@alu.edu.gva.es');
      expect(mail.subject).toMatch(subject);
      expect(mail.text).toMatch(greeting);
      expect(mail.text).toContain(LINK);
      expect(mail.text).toMatch(date);
      expect(mail.text).toContain('18:30');
    },
  );
});
