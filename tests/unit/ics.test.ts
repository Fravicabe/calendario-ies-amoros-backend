import { describe, expect, it } from 'vitest';
import { buildCalendar, escapeText, foldLine, type IcsEvent } from '../../src/modules/ical/ics.js';

// Solo datos inventados.
const base: IcsEvent = {
  uid: 'abc@calendario-ies-amoros',
  updatedAt: new Date('2026-11-02T08:30:00.000Z'),
  date: '2026-11-10',
  endDate: '2026-11-10',
  summary: 'Examen · Programación: Tema 3',
  category: 'Examen',
};

/** Deshace el plegado de líneas (RFC 5545 §3.1). */
const unfold = (ics: string) => ics.replace(/\r\n /g, '').split('\r\n');

describe('escapeText', () => {
  it('escapa barra invertida, punto y coma, coma y saltos de línea', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe(String.raw`a\\b\;c\,d\ne`);
    expect(escapeText('uno\r\ndos\rtres')).toBe('uno\\ndos\\ntres');
  });

  it('no deja inyectar propiedades ni eventos nuevos', () => {
    const ics = buildCalendar('Cal', [
      { ...base, summary: 'Hola\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Falso\u0000\u001b' },
    ]);
    const lines = unfold(ics);
    expect(lines.filter((l) => l === 'BEGIN:VEVENT')).toHaveLength(1);
    expect(lines).toContain('SUMMARY:Hola\\nEND:VEVENT\\nBEGIN:VEVENT\\nSUMMARY:Falso');
    // eslint-disable-next-line no-control-regex
    expect(ics).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });
});

describe('foldLine', () => {
  it('no toca las líneas cortas', () => {
    expect(foldLine('SUMMARY:corto')).toBe('SUMMARY:corto');
  });

  it('pliega a 75 octetos sin partir caracteres de varios bytes', () => {
    const line = `SUMMARY:${'ñ'.repeat(100)}€`;
    const folded = foldLine(line);
    const parts = folded.split('\r\n ');
    expect(parts.length).toBeGreaterThan(1);
    parts.forEach((part, i) => {
      // Las líneas de continuación llevan además el espacio inicial.
      expect(Buffer.byteLength(part, 'utf8') + (i === 0 ? 0 : 1)).toBeLessThanOrEqual(75);
      expect(part).not.toContain('�');
    });
    expect(parts.join('')).toBe(line);
  });
});

describe('buildCalendar', () => {
  it('incluye el enlace de la entrada como URL', () => {
    const url = 'https://aules.edu.gva.es/fp/mod/assign/view.php?id=123';
    const lines = unfold(buildCalendar('Calendario', [{ ...base, url }]));
    expect(lines).toContain(`URL:${url}`);
    expect(unfold(buildCalendar('Calendario', [base])).some((l) => l.startsWith('URL:'))).toBe(
      false,
    );
  });

  it('usa CRLF, termina en salto de línea e incluye la zona horaria de Madrid', () => {
    const ics = buildCalendar('Calendario', []);
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '')).not.toContain('\n');
    const lines = unfold(ics);
    expect(lines[0]).toBe('BEGIN:VCALENDAR');
    expect(lines).toContain('VERSION:2.0');
    expect(lines).toContain('TZID:Europe/Madrid');
    expect(lines).toContain('X-WR-CALNAME:Calendario');
    expect(lines.at(-2)).toBe('END:VCALENDAR');
  });

  it('un evento de día completo termina el día siguiente al último', () => {
    const lines = unfold(buildCalendar('C', [{ ...base, endDate: '2026-11-12' }]));
    expect(lines).toContain('DTSTART;VALUE=DATE:20261110');
    expect(lines).toContain('DTEND;VALUE=DATE:20261113');
    expect(lines).toContain('UID:abc@calendario-ies-amoros');
    expect(lines).toContain('DTSTAMP:20261102T083000Z');
    expect(lines).toContain('CATEGORIES:Examen');
    expect(lines).toContain('TRANSP:TRANSPARENT');
    expect(lines.some((l) => l.startsWith('DESCRIPTION'))).toBe(false);
  });

  it('cambia de mes y de año al calcular el final', () => {
    const lines = unfold(
      buildCalendar('C', [{ ...base, date: '2026-12-31', endDate: '2026-12-31' }]),
    );
    expect(lines).toContain('DTEND;VALUE=DATE:20270101');
  });

  it('un evento con hora dura una hora en hora de Madrid, sin pasar de medianoche', () => {
    const lines = unfold(
      buildCalendar('C', [
        { ...base, time: '09:15', description: 'Aula 2' },
        { ...base, uid: 'tarde', time: '23:30' },
      ]),
    );
    expect(lines).toContain('DTSTART;TZID=Europe/Madrid:20261110T091500');
    expect(lines).toContain('DTEND;TZID=Europe/Madrid:20261110T101500');
    expect(lines).toContain('DESCRIPTION:Aula 2');
    expect(lines).toContain('DTEND;TZID=Europe/Madrid:20261110T235900');
  });
});
