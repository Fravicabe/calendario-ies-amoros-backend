import type { Locale, Role } from '../modules/users/model.js';

/**
 * Centro inventado para desarrollo y pruebas. Ninguna persona es real: los nombres son
 * ficticios y los correos llevan el dominio exigido por la validación del modelo.
 * No añadas nunca datos reales de alumnado o profesorado.
 */
export const SEED_ACADEMIC_YEAR = '2026-2027';

export interface SeedUser {
  key: string;
  name: string;
  email: string;
  role: Role;
  locale: Locale;
}

export const SEED_USERS: readonly SeedUser[] = [
  {
    key: 'admin',
    name: 'Jefatura de Pruebas',
    email: 'jefatura.prueba@edu.gva.es',
    role: 'admin',
    locale: 'es',
  },
  {
    key: 'tutorDaw',
    name: 'Marta Tutora Prueba',
    email: 'marta.tutora.prueba@edu.gva.es',
    role: 'teacher',
    locale: 'es',
  },
  {
    key: 'profeBd',
    name: 'Pablo Bases Prueba',
    email: 'pablo.bases.prueba@edu.gva.es',
    role: 'teacher',
    locale: 'ca-valencia',
  },
  {
    key: 'profeSmr',
    name: 'Elena Redes Prueba',
    email: 'elena.redes.prueba@edu.gva.es',
    role: 'teacher',
    locale: 'en',
  },
  {
    key: 'delegadoDaw',
    name: 'Nuria Delegada Prueba',
    email: 'nuria.delegada.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'es',
  },
  {
    key: 'subdelegadoDaw',
    name: 'Iván Subdelegado Prueba',
    email: 'ivan.subdelegado.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'ca-valencia',
  },
  {
    key: 'alumnoDaw1',
    name: 'Lucía Alumna Prueba',
    email: 'lucia.alumna.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'es',
  },
  {
    key: 'alumnoDaw2',
    name: 'Hugo Alumno Prueba',
    email: 'hugo.alumno.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'es',
  },
  {
    key: 'alumnoSmr1',
    name: 'Carla Redes Alumna Prueba',
    email: 'carla.redes.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'es',
  },
  {
    key: 'alumnoSmr2',
    name: 'Álex Redes Alumno Prueba',
    email: 'alex.redes.prueba@alu.edu.gva.es',
    role: 'student',
    locale: 'en',
  },
];

export interface SeedCourse {
  key: string;
  name: string;
  cycle: string;
  level: 'medio' | 'superior';
  tutorKey?: string;
  delegateKey?: string;
  subdelegateKey?: string;
  studentKeys: readonly string[];
}

export const SEED_COURSES: readonly SeedCourse[] = [
  {
    key: 'daw1',
    name: '1º DAW',
    cycle: 'DAW',
    level: 'superior',
    tutorKey: 'tutorDaw',
    delegateKey: 'delegadoDaw',
    subdelegateKey: 'subdelegadoDaw',
    studentKeys: ['delegadoDaw', 'subdelegadoDaw', 'alumnoDaw1', 'alumnoDaw2'],
  },
  {
    key: 'smr1',
    name: '1º SMR',
    cycle: 'SMR',
    level: 'medio',
    studentKeys: ['alumnoSmr1', 'alumnoSmr2'],
  },
];

export interface SeedSubject {
  name: string;
  courseKeys: readonly string[];
  teacherKeys: readonly string[];
}

export const SEED_SUBJECTS: readonly SeedSubject[] = [
  { name: 'Bases de Datos', courseKeys: ['daw1'], teacherKeys: ['profeBd'] },
  { name: 'Programación', courseKeys: ['daw1'], teacherKeys: ['tutorDaw'] },
  { name: 'Redes Locales', courseKeys: ['smr1'], teacherKeys: ['profeSmr'] },
  // Una asignatura común a varios cursos, como IPE.
  { name: 'IPE', courseKeys: ['daw1', 'smr1'], teacherKeys: ['tutorDaw', 'profeSmr'] },
];
