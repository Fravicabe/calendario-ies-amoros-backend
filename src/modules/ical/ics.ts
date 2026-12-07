import { addDays } from '../../lib/dates.js';

/**
 * Generador mínimo de iCalendar (RFC 5545) para el feed de solo lectura. Sin dependencias:
 * solo hacen falta eventos de día completo o con hora, en la zona horaria de Madrid.
 */

export const TIMEZONE = 'Europe/Madrid';

export interface IcsEvent {
  uid: string;
  /** Última modificación (DTSTAMP y LAST-MODIFIED). */
  updatedAt: Date;
  /** `YYYY-MM-DD`. */
  date: string;
  /** `YYYY-MM-DD`, igual o posterior a `date`. */
  endDate: string;
  /** `HH:mm` en hora de Madrid; sin hora, el evento ocupa días completos. */
  time?: string | undefined;
  summary: string;
  description?: string | undefined;
  /** Enlace `https:` ya validado al guardar (sin espacios ni saltos de línea). */
  url?: string | undefined;
  category: string;
}

/** Duración de un evento con hora (un examen típico). */
const TIMED_EVENT_MINUTES = 60;

// Reglas de horario de verano de la UE (último domingo de marzo y de octubre).
const VTIMEZONE = [
  'BEGIN:VTIMEZONE',
  `TZID:${TIMEZONE}`,
  'BEGIN:DAYLIGHT',
  'TZOFFSETFROM:+0100',
  'TZOFFSETTO:+0200',
  'TZNAME:CEST',
  'DTSTART:19700329T020000',
  'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
  'END:DAYLIGHT',
  'BEGIN:STANDARD',
  'TZOFFSETFROM:+0200',
  'TZOFFSETTO:+0100',
  'TZNAME:CET',
  'DTSTART:19701025T030000',
  'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
  'END:STANDARD',
  'END:VTIMEZONE',
];

/**
 * Escapa un valor de texto: barra invertida, punto y coma, coma y saltos de línea. Quita
 * otros caracteres de control para que nadie pueda inyectar propiedades en el feed.
 */
export function escapeText(value: string): string {
  return (
    value
      .replace(/\r\n?/g, '\n')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\n/g, '\\n')
  );
}

/** Pliega una línea en trozos de 75 octetos como máximo, sin partir caracteres UTF-8. */
export function foldLine(line: string): string {
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char, 'utf8');
    // La primera línea admite 75 octetos; las siguientes, 74 más el espacio inicial.
    const max = parts.length === 0 ? 75 : 74;
    if (size + bytes > max) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const compactDate = (date: string) => date.replaceAll('-', '');

function utcStamp(date: Date): string {
  return `${date.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
}

/** Suma minutos a `HH:mm`; si pasa de medianoche, se queda en 23:59. */
function addMinutes(time: string, minutes: number): string {
  const [h = 0, m = 0] = time.split(':').map(Number);
  const total = Math.min(h * 60 + m + minutes, 23 * 60 + 59);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}${String(total % 60).padStart(2, '0')}`;
}

function eventLines(event: IcsEvent): string[] {
  const timing = event.time
    ? [
        `DTSTART;TZID=${TIMEZONE}:${compactDate(event.date)}T${event.time.replace(':', '')}00`,
        `DTEND;TZID=${TIMEZONE}:${compactDate(event.endDate)}T${addMinutes(event.time, TIMED_EVENT_MINUTES)}00`,
      ]
    : [
        `DTSTART;VALUE=DATE:${compactDate(event.date)}`,
        // En días completos, el final no se incluye: el día siguiente al último.
        `DTEND;VALUE=DATE:${compactDate(addDays(event.endDate, 1))}`,
      ];
  return [
    'BEGIN:VEVENT',
    `UID:${event.uid}`,
    `DTSTAMP:${utcStamp(event.updatedAt)}`,
    `LAST-MODIFIED:${utcStamp(event.updatedAt)}`,
    ...timing,
    `SUMMARY:${escapeText(event.summary)}`,
    ...(event.description ? [`DESCRIPTION:${escapeText(event.description)}`] : []),
    ...(event.url ? [`URL:${event.url}`] : []),
    `CATEGORIES:${escapeText(event.category)}`,
    // No ocupa tiempo en la agenda: es un aviso, no una reunión.
    'TRANSP:TRANSPARENT',
    'END:VEVENT',
  ];
}

/** Documento iCalendar completo, con saltos de línea CRLF. */
export function buildCalendar(name: string, events: readonly IcsEvent[]): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IES Hermanos Amoros//Calendario//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
    `X-WR-TIMEZONE:${TIMEZONE}`,
    // Cada cuánto conviene volver a pedirlo (lo respetan algunos clientes).
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
    ...VTIMEZONE,
    ...events.flatMap(eventLines),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
