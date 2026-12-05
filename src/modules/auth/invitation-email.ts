import type { MailMessage } from '../../lib/mailer.js';
import type { Locale } from '../users/model.js';

const DATE_LOCALES: Record<Locale, string> = {
  es: 'es-ES',
  'ca-valencia': 'ca-ES-valencia',
  en: 'en-GB',
};

const TEMPLATES: Record<
  Locale,
  { subject: string; text: (name: string, link: string, expires: string) => string }
> = {
  es: {
    subject: 'Activa tu cuenta del calendario del IES Hermanos Amorós',
    text: (name, link, expires) =>
      `Hola, ${name}:\n\n` +
      'Te han dado de alta en el calendario de exámenes y entregas del IES Hermanos Amorós. ' +
      'Para activar tu cuenta y elegir tu contraseña, abre este enlace:\n\n' +
      `${link}\n\n` +
      `El enlace caduca el ${expires} y solo se puede usar una vez. ` +
      'Si no esperabas este correo, ignóralo.',
  },
  'ca-valencia': {
    subject: "Activa el teu compte del calendari de l'IES Hermanos Amorós",
    text: (name, link, expires) =>
      `Hola, ${name}:\n\n` +
      "T'han donat d'alta en el calendari d'exàmens i lliuraments de l'IES Hermanos Amorós. " +
      'Per a activar el teu compte i triar la contrasenya, obri este enllaç:\n\n' +
      `${link}\n\n` +
      `L'enllaç caduca el ${expires} i només es pot utilitzar una vegada. ` +
      "Si no esperaves este correu, ignora'l.",
  },
  en: {
    subject: 'Activate your IES Hermanos Amorós calendar account',
    text: (name, link, expires) =>
      `Hi ${name},\n\n` +
      'You have been added to the IES Hermanos Amorós exams and assignments calendar. ' +
      'To activate your account and choose your password, open this link:\n\n' +
      `${link}\n\n` +
      `The link expires on ${expires} and can only be used once. ` +
      'If you were not expecting this email, you can ignore it.',
  },
};

/** Correo de invitación en el idioma del usuario, con la fecha en hora de Madrid. */
export function invitationEmail(
  user: { name: string; email: string; locale: Locale },
  link: string,
  expiresAt: Date,
): MailMessage {
  const template = TEMPLATES[user.locale];
  const expires = new Intl.DateTimeFormat(DATE_LOCALES[user.locale], {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Madrid',
  }).format(expiresAt);
  return {
    to: user.email,
    subject: template.subject,
    text: template.text(user.name, link, expires),
  };
}
