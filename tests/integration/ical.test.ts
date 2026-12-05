import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/create-app.js';
import { hashToken } from '../../src/lib/crypto.js';
import { createLogger } from '../../src/lib/logger.js';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { User } from '../../src/modules/users/model.js';
import { createApiRouter } from '../../src/routes.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  ORIGIN,
  PEPPER,
  type Client,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
// El feed abarca desde 60 días atrás: fijamos "hoy" para que no dependa de la fecha real.
// (Sin temporizadores falsos: los índices TTL de Mongo usan la hora real.)
const START = new Date('2026-11-01T10:00:00.000Z');
let clock = START;
const { app, deps } = buildApi({ now: () => clock });

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.syncIndexes(), Session.syncIndexes(), RateLimit.syncIndexes()]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  clock = START;
  await clearTestDb();
});

const URL_PATTERN =
  /^https:\/\/calendario\.example\.test\/api\/v1\/ical\/([A-Za-z0-9_-]{43})\.ics$/;

/** Crea (o regenera) el enlace y devuelve la ruta relativa del feed y el token. */
async function newLink(client: Client) {
  const res = await client.post('/ical/token');
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const url = (res.body as { url: string }).url;
  const token = URL_PATTERN.exec(url)?.[1];
  expect(token).toBeDefined();
  return { path: url.slice(ORIGIN.length), token: token ?? '' };
}

const feed = (path: string) => request(app).get(path);

/** Líneas del feed, deshaciendo el plegado. */
const linesOf = (text: string) => text.replace(/\r\n /g, '').split('\r\n');
const summaries = (text: string) =>
  linesOf(text)
    .filter((l) => l.startsWith('SUMMARY:'))
    .map((l) => l.slice('SUMMARY:'.length))
    .sort();

async function create(client: Client, body: object): Promise<{ id: string }> {
  const res = await client.post('/entries', body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as { id: string };
}

describe('enlace iCal (T036): gestión', () => {
  it('se crea con sesión; solo se guarda el hash y nunca sale en la API', async () => {
    const alumna = await newUser('student', 'Alumna');
    const client = await clientFor(app, alumna);
    expect((await client.get('/ical/token')).body).toEqual({ active: false });

    const { token } = await newLink(client);
    const stored = await User.findById(alumna._id).select('+icalTokenHash').lean();
    expect(stored?.icalTokenHash).toBe(hashToken(token, PEPPER));
    expect(stored?.icalTokenHash).not.toContain(token);
    expect((await client.get('/ical/token')).body).toEqual({ active: true });

    const me = await client.get('/auth/me');
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toContain('icalTokenHash');
    expect(JSON.stringify(me.body)).not.toContain(token);
  });

  it('regenerar invalida el enlace anterior y revocar invalida el actual', async () => {
    const profe = await newUser('teacher', 'Profe');
    const client = await clientFor(app, profe);
    const first = await newLink(client);
    expect((await feed(first.path)).status).toBe(200);

    const second = await newLink(client);
    expect(second.token).not.toBe(first.token);
    expect((await feed(first.path)).status).toBe(404);
    expect((await feed(second.path)).status).toBe(200);

    expect((await client.delete('/ical/token')).status).toBe(204);
    expect((await feed(second.path)).status).toBe(404);
    expect((await client.get('/ical/token')).body).toEqual({ active: false });
    // Revocar sin enlace no falla.
    expect((await client.delete('/ical/token')).status).toBe(204);
  });

  it('gestionarlo exige sesión, y crear o revocar, además, el token CSRF', async () => {
    const anon = await clientFor(app);
    expect((await anon.get('/ical/token')).status).toBe(401);
    expect((await anon.post('/ical/token')).status).toBe(401);
    expect((await anon.delete('/ical/token')).status).toBe(401);

    const alumna = await newUser('student');
    const client = await clientFor(app, alumna);
    const noCsrf = await client.post('/ical/token').set('X-CSRF-Token', 'otro');
    expect(noCsrf.status).toBe(403);
    expect(
      (await client.delete('/ical/token').set('Origin', 'https://otro.example.test')).status,
    ).toBe(403);
  });

  it('enlaces mal formados, inventados o de cuentas desactivadas: 404 sin pistas', async () => {
    const alumna = await newUser('student');
    const { path, token } = await newLink(await clientFor(app, alumna));

    for (const bad of [
      '/api/v1/ical/abc.ics',
      `/api/v1/ical/${token.slice(1)}x.ics`,
      `/api/v1/ical/${'A'.repeat(43)}.ics`,
      `/api/v1/ical/${token}.ics.ics`,
      `/api/v1/ical/${token}`,
    ]) {
      const res = await feed(bad);
      expect(res.status, bad).toBe(404);
      expect(errorOf(res).code).toBe('NOT_FOUND');
    }

    await User.updateOne({ _id: alumna._id }, { $set: { status: 'disabled' } });
    expect((await feed(path)).status).toBe(404);
  });
});

describe('enlace iCal (T036): contenido', () => {
  /** 1º DAW y 2º SMR; `profe` da clase en los dos. */
  async function setup() {
    const [alumna, delegada, profe, alumnoSmr] = await Promise.all([
      newUser('student', 'Alumna'),
      newUser('student', 'Delegada'),
      newUser('teacher', 'Profe'),
      newUser('student', 'Alumno SMR'),
    ]);
    const daw = await newCourse('1º DAW', { delegateId: delegada._id });
    const smr = await newCourse('2º SMR');
    const prog = await newSubject('Programación', [daw._id], [profe._id]);
    const redes = await newSubject('Redes', [smr._id], [profe._id]);
    await Promise.all([
      enroll(alumna._id, daw._id),
      enroll(delegada._id, daw._id),
      enroll(alumnoSmr._id, smr._id),
    ]);
    const c = {
      alumna: await clientFor(app, alumna),
      delegada: await clientFor(app, delegada),
      profe: await clientFor(app, profe),
    };

    await create(c.profe, {
      type: 'exam',
      title: 'Tema 3; bucles, arrays',
      date: '2026-11-10',
      time: '09:15',
      courseId: daw.id,
      subjectId: prog.id,
      description: 'Aula 2',
    });
    await create(c.profe, {
      type: 'assignment',
      title: 'Práctica de redes',
      date: '2026-11-12',
      courseId: smr.id,
      subjectId: redes.id,
    });
    await create(c.alumna, { type: 'personal_note', title: 'Dentista', date: '2026-11-11' });
    const groupNote = {
      type: 'group_note',
      date: '2026-11-09',
      endDate: '2026-11-13',
      courseId: daw.id,
    };
    await create(c.delegada, { ...groupNote, title: 'Excursión', visibility: 'course' });
    await create(c.delegada, { ...groupNote, title: 'Solo profes', visibility: 'teachers' });
    const hidden = await create(c.delegada, {
      ...groupNote,
      title: 'Ocultada',
      visibility: 'course',
    });
    expect((await c.profe.patch(`/entries/${hidden.id}`, { hidden: true })).status).toBe(200);
    return c;
  }

  it('el alumnado ve lo de su curso, sin notas personales, "solo profesorado" ni ocultas', async () => {
    const c = await setup();
    const { path } = await newLink(c.alumna);
    const res = await feed(path);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toBe('inline; filename="calendario.ics"');
    expect(summaries(res.text)).toEqual([
      String.raw`Examen · Programación: Tema 3\; bucles\, arrays`,
      'Nota del grupo: Excursión',
    ]);
    expect(res.text).not.toContain('Dentista');
    expect(res.text).not.toContain('Solo profes');
    expect(res.text).not.toContain('Ocultada');
    expect(res.text).not.toContain('redes');
    const lines = linesOf(res.text);
    expect(lines).toContain('X-WR-CALNAME:Calendario IES Hermanos Amorós');
    expect(lines).toContain('DTSTART;TZID=Europe/Madrid:20261110T091500');
    expect(lines).toContain('DESCRIPTION:Aula 2');
    expect(lines).toContain('DTEND;VALUE=DATE:20261114');
  });

  it('la autora de la nota "solo profesorado" tampoco la recibe en el feed', async () => {
    const c = await setup();
    const res = await feed((await newLink(c.delegada)).path);
    expect(res.text).not.toContain('Solo profes');
    expect(res.text).not.toContain('Ocultada');
    expect(summaries(res.text)).toContain('Nota del grupo: Excursión');
  });

  it('el profesorado de varios cursos ve el curso en cada evento y en su idioma', async () => {
    const c = await setup();
    const profe = await User.findOne({ name: 'Profe' });
    await User.updateOne({ _id: profe?._id }, { $set: { locale: 'ca-valencia' } });
    const res = await feed((await newLink(c.profe)).path);
    expect(summaries(res.text)).toEqual(
      [
        String.raw`Examen · 1º DAW · Programación: Tema 3\; bucles\, arrays`,
        'Lliurament · 2º SMR · Redes: Práctica de redes',
        'Nota del grup · 1º DAW: Excursión',
      ].sort(),
    );
    expect(linesOf(res.text)).toContain('X-WR-CALNAME:Calendari IES Hermanos Amorós');
    expect(res.text).not.toContain('Dentista');
  });

  it('solo incluye de 60 días atrás a un año adelante', async () => {
    const c = await setup();
    const { path } = await newLink(c.alumna);
    // 61 días después del 10 de noviembre el examen ya queda fuera; la nota acaba el 13.
    clock = new Date('2027-01-10T10:00:00.000Z');
    expect(summaries((await feed(path)).text)).toEqual(['Nota del grupo: Excursión']);
    clock = new Date('2027-01-13T10:00:00.000Z');
    expect(summaries((await feed(path)).text)).toEqual([]);
    // Y lo que está a más de un año vista tampoco.
    clock = new Date('2025-11-01T10:00:00.000Z');
    expect(summaries((await feed(path)).text)).toEqual([]);
    clock = new Date('2025-11-10T10:00:00.000Z');
    expect(summaries((await feed(path)).text)).toEqual([
      String.raw`Examen · Programación: Tema 3\; bucles\, arrays`,
      'Nota del grupo: Excursión',
    ]);
  });

  it('el token no aparece en los logs de la petición', async () => {
    const lines: string[] = [];
    const logged = createApp({
      logger: createLogger(
        { level: 'info' },
        new Writable({
          write(chunk: Buffer, _enc, cb) {
            lines.push(chunk.toString());
            cb();
          },
        }),
      ),
      extraRoutes: createApiRouter(deps),
    });
    const alumna = await newUser('student');
    const { path, token } = await newLink(await clientFor(app, alumna));
    expect((await request(logged).get(path)).status).toBe(200);
    // pino-http escribe al terminar la respuesta.
    await vi.waitFor(() => {
      expect(lines.join('')).toContain('/api/v1/ical/[REDACTADO].ics');
    });
    expect(lines.join('')).not.toContain(token);
  });
});
