/** Curso académico con formato `2026-2027`: dos años consecutivos. */
export const ACADEMIC_YEAR_PATTERN = /^(\d{4})-(\d{4})$/;

export function isAcademicYear(value: string): boolean {
  const match = ACADEMIC_YEAR_PATTERN.exec(value);
  if (!match) return false;
  return Number(match[2]) === Number(match[1]) + 1;
}

/** Dominios de correo de la Conselleria. */
export const STUDENT_EMAIL_DOMAIN = '@alu.edu.gva.es';
export const STAFF_EMAIL_DOMAIN = '@edu.gva.es';

/**
 * ¿Es un correo del dominio indicado? Ya debe venir en minúsculas y sin espacios.
 * La parte local solo admite los caracteres habituales de las cuentas de la Conselleria.
 */
export function isInstitutionalEmail(email: string, domain: string): boolean {
  if (email.length > 254 || !email.endsWith(domain)) return false;
  return /^[a-z0-9._%+-]+$/.test(email.slice(0, -domain.length));
}
