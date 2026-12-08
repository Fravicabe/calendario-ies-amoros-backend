import type { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LegacyItem, LegacyPhoto } from '../../src/modules/legacy/model.js';
import type { LegacyItemResponse } from '../../src/modules/legacy/schemas.js';
import { Course } from '../../src/modules/courses/model.js';
import {
  buildApi,
  clientFor,
  enroll,
  errorOf,
  newCourse,
  newSubject,
  newUser,
  YEAR,
  type Client,
} from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Legado (spec 002), escenarios L1 y L2. Centro, personas y fotos inventados.
const { app } = buildApi();

/** JPEG mínimo con EXIF (GPS y modelo de móvil) y un comentario. */
function jpegWithGps(extra = 0): Buffer {
  const segment = (marker: number, payload: Buffer) => {
    const head = Buffer.from([0xff, marker, 0, 0]);
    head.writeUInt16BE(payload.length + 2, 2);
    return Buffer.concat([head, payload]);
  };
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    segment(0xe0, Buffer.from('JFIF\0\x01\x01', 'latin1')),
    segment(0xe1, Buffer.from('Exif\0\0GPS 38.63N 0.86W iPhone', 'latin1')),
    segment(0xfe, Buffer.from('GPS comentario', 'latin1')),
    segment(0xda, Buffer.alloc(10, 2)),
    Buffer.alloc(40 + extra, 7),
    Buffer.from([0xff, 0xd9]),
  ]);
}

interface World {
  daw2: Types.ObjectId;
  smr: Types.ObjectId;
  ipe: Types.ObjectId;
  bd: Types.ObjectId;
  alumna: Client;
  otroAlumno: Client;
  profe: Client;
  tutorDaw2: Client;
  admin: Client;
  jefa: Client;
  profeId: Types.ObjectId;
}

let w: World;

beforeAll(startTestDb, 120_000);
afterAll(stopTestDb);
beforeEach(async () => {
  await clearTestDb();
  const [alumna, otro, profe, tutor, admin, jefa] = await Promise.all([
    newUser('student', 'Alumna Donante'),
    newUser('student', 'Alumno Lector'),
    newUser('teacher', 'Profe Sin Tutoría'),
    newUser('teacher', 'Tutora DAW'),
    newUser('admin'),
    newUser('teacher', 'Jefa de Estudios'),
  ]);
  await jefa.updateOne({
    $set: { headOfStudies: { grantedBy: admin._id, grantedAt: new Date() } },
  });
  const [daw1, daw2, smr] = await Promise.all([
    newCourse('1º DAW'),
    newCourse('2º DAW', { tutorId: tutor._id }),
    newCourse('1º SMR', { cycle: 'SMR', level: 'medio' }),
  ]);
  // IPE II se imparte en 2º DAW y en 1º SMR; BD, solo en 1º DAW.
  const [ipe, bd] = await Promise.all([
    newSubject('IPE II', [daw2._id, smr._id], [profe._id]),
    newSubject('Bases de Datos', [daw1._id], [profe._id]),
  ]);
  await Promise.all([enroll(alumna._id, daw2._id), enroll(otro._id, smr._id)]);
  w = {
    daw2: daw2._id,
    smr: smr._id,
    ipe: ipe._id,
    bd: bd._id,
    alumna: await clientFor(app, alumna),
    otroAlumno: await clientFor(app, otro),
    profe: await clientFor(app, profe),
    tutorDaw2: await clientFor(app, tutor),
    admin: await clientFor(app, admin),
    jefa: await clientFor(app, jefa),
    profeId: profe._id,
  };
});

const book = (extra: Record<string, unknown> = {}) => ({
  name: 'Libro de IPE II',
  description: 'Con algún subrayado a lápiz',
  kind: 'loan',
  condition: 'good',
  subjectId: w.ipe.toString(),
  courseId: w.daw2.toString(),
  noPeopleDeclared: true,
  ...extra,
});

async function propose(extra: Record<string, unknown> = {}): Promise<LegacyItemResponse> {
  const res = await w.alumna.post('/legacy/items', book(extra));
  expect(res.status).toBe(201);
  return res.body as LegacyItemResponse;
}

async function approved(): Promise<LegacyItemResponse> {
  const item = await propose();
  const res = await w.tutorDaw2.post(`/legacy/items/${item.id}/approve`, {
    location: 'Biblioteca',
    estimatedValueCents: 2500,
  });
  expect(res.status).toBe(200);
  return res.body as LegacyItemResponse;
}

const items = (res: { body: unknown }) => (res.body as { items: LegacyItemResponse[] }).items;

describe('L1 · ofrecer un objeto', () => {
  it('queda pendiente, con la promoción y los cursos donde se imparte la asignatura', async () => {
    const item = await propose();
    expect(item).toMatchObject({
      status: 'proposed',
      subjectName: 'IPE II',
      promotion: { courseName: '2º DAW', academicYear: YEAR },
      mine: true,
      canManage: false,
      location: null,
    });
    expect(item.relatedCourses.map((c) => c.name)).toEqual(['1º SMR', '2º DAW']);
    // RF-L02: el alumnado nunca recibe nombres ni el historial.
    expect(item).not.toHaveProperty('donor');
    expect(item).not.toHaveProperty('history');
  });

  it('nadie más del alumnado lo ve hasta que se aprueba', async () => {
    const item = await propose();
    expect((await w.otroAlumno.get(`/legacy/items/${item.id}`)).status).toBe(404);
    expect(items(await w.otroAlumno.get('/legacy/items'))).toEqual([]);
    expect(items(await w.otroAlumno.get('/legacy/items?status=proposed'))).toEqual([]);
    expect(items(await w.alumna.get('/legacy/items?mine=true')).map((i) => i.id)).toEqual([
      item.id,
    ]);
  });

  it('el profesorado ve quién lo donó y el historial (RF-L01, RF-L02)', async () => {
    const item = await propose();
    const res = await w.profe.get(`/legacy/items/${item.id}`);
    expect(res.status).toBe(200);
    const seen = res.body as LegacyItemResponse;
    expect(seen.donor?.name).toBe('Alumna Donante');
    expect(seen.history?.map((h) => [h.action, h.by.name])).toEqual([
      ['proposed', 'Alumna Donante'],
    ]);
  });

  it('solo de una asignatura de su curso, declarando que no salen personas', async () => {
    const notMine = await w.alumna.post('/legacy/items', book({ courseId: w.smr.toString() }));
    expect([notMine.status, errorOf(notMine).code]).toEqual([400, 'INVALID_COURSE']);
    const otherSubject = await w.alumna.post('/legacy/items', book({ subjectId: w.bd.toString() }));
    expect([otherSubject.status, errorOf(otherSubject).code]).toEqual([400, 'INVALID_SUBJECT']);
    const people = await w.alumna.post('/legacy/items', book({ noPeopleDeclared: false }));
    expect(people.status).toBe(400);
    const extra = await w.alumna.post('/legacy/items', book({ status: 'available' }));
    expect(extra.status).toBe(400);
    expect((await w.profe.post('/legacy/items', book())).status).toBe(403);
  });

  it('proponer y anular sin fin no vale: como mucho 10 propuestas en 24 horas', async () => {
    for (let i = 0; i < 10; i += 1) {
      const item = await propose({ name: `Libro ${String(i)}` });
      expect((await w.alumna.post(`/legacy/items/${item.id}/withdraw`)).status).toBe(200);
    }
    const res = await w.alumna.post('/legacy/items', book());
    expect([res.status, errorOf(res).code]).toEqual([429, 'DAILY_PROPOSAL_LIMIT']);
  });

  it('como mucho 5 propuestas pendientes a la vez', async () => {
    for (let i = 0; i < 5; i += 1) await propose({ name: `Libro ${String(i)}` });
    const res = await w.alumna.post('/legacy/items', book());
    expect([res.status, errorOf(res).code]).toEqual([409, 'PROPOSAL_LIMIT']);
  });
});

describe('L2 · recibir y aprobar', () => {
  it('la tutoría de un curso relacionado lo aprueba y pasa al catálogo', async () => {
    const item = await approved();
    expect(item).toMatchObject({ status: 'available', location: 'Biblioteca', canManage: true });
    expect(item.estimatedValueCents).toBe(2500);
    expect(item.history?.map((h) => h.action)).toEqual(['proposed', 'approved']);

    const seen = items(await w.otroAlumno.get('/legacy/items'));
    expect(seen.map((i) => [i.name, i.promotion?.courseName, i.location])).toEqual([
      ['Libro de IPE II', '2º DAW', 'Biblioteca'],
    ]);
    expect(seen[0]).not.toHaveProperty('donor');
    expect(seen[0]).not.toHaveProperty('estimatedValueCents');
  });

  it('el profesorado que no es de un curso relacionado no puede aprobar', async () => {
    const item = await propose();
    const res = await w.profe.post(`/legacy/items/${item.id}/approve`, { location: 'Aula' });
    expect(res.status).toBe(403);
    expect(
      (await w.alumna.post(`/legacy/items/${item.id}/approve`, { location: 'X' })).status,
    ).toBe(403);
  });

  it('aprobar dos veces o sin ubicación no vale', async () => {
    const item = await approved();
    const again = await w.admin.post(`/legacy/items/${item.id}/approve`, { location: 'Aula' });
    expect([again.status, errorOf(again).code]).toEqual([409, 'INVALID_STATUS']);
    const other = await propose({ name: 'Calculadora' });
    expect((await w.admin.post(`/legacy/items/${other.id}/approve`, {})).status).toBe(400);
  });

  it('rechazar con un motivo borra sus fotos', async () => {
    const item = await propose();
    await w.alumna.upload(`/legacy/items/${item.id}/photos`, jpegWithGps(), 'image/jpeg');
    const res = await w.jefa.post(`/legacy/items/${item.id}/reject`, { reason: 'Muy deteriorado' });
    expect(res.status).toBe(200);
    expect((res.body as LegacyItemResponse).status).toBe('rejected');
    expect((res.body as LegacyItemResponse).history?.at(-1)?.note).toBe('Muy deteriorado');
    expect(await LegacyPhoto.countDocuments()).toBe(0);
    expect((await w.jefa.post(`/legacy/items/${item.id}/reject`, {})).status).toBe(400);
  });

  it('el donante anula su propuesta; nadie más puede', async () => {
    const item = await propose();
    expect((await w.admin.post(`/legacy/items/${item.id}/withdraw`)).status).toBe(403);
    const res = await w.alumna.post(`/legacy/items/${item.id}/withdraw`);
    expect((res.body as LegacyItemResponse).status).toBe('withdrawn');
    const again = await w.alumna.post(`/legacy/items/${item.id}/withdraw`);
    expect(errorOf(again).code).toBe('INVALID_STATUS');
  });

  it('se retira del catálogo un objeto disponible', async () => {
    const item = await approved();
    const res = await w.admin.post(`/legacy/items/${item.id}/retire`, { reason: 'Se ha perdido' });
    expect((res.body as LegacyItemResponse).status).toBe('retired');
    expect(items(await w.otroAlumno.get('/legacy/items'))).toEqual([]);
  });

  it('corregir: el donante mientras está pendiente; quien gestiona, también ubicación y valor', async () => {
    const item = await propose();
    const fixed = await w.alumna.patch(`/legacy/items/${item.id}`, { name: 'Libro IPE II (2026)' });
    expect((fixed.body as LegacyItemResponse).name).toBe('Libro IPE II (2026)');
    expect((await w.alumna.patch(`/legacy/items/${item.id}`, { location: 'Casa' })).status).toBe(
      403,
    );
    expect((await w.alumna.patch(`/legacy/items/${item.id}`, {})).status).toBe(400);
    await w.tutorDaw2.post(`/legacy/items/${item.id}/approve`, { location: 'Biblioteca' });
    expect((await w.alumna.patch(`/legacy/items/${item.id}`, { name: 'Otro' })).status).toBe(403);
    const value = await w.tutorDaw2.patch(`/legacy/items/${item.id}`, {
      estimatedValueCents: 3000,
      location: 'Departamento de Informática',
    });
    expect(value.body).toMatchObject({
      estimatedValueCents: 3000,
      location: 'Departamento de Informática',
    });
    const cleared = await w.tutorDaw2.patch(`/legacy/items/${item.id}`, {
      estimatedValueCents: null,
    });
    expect((cleared.body as LegacyItemResponse).estimatedValueCents).toBeNull();
  });
});

describe('catálogo', () => {
  it('filtra por curso, asignatura (sin tildes) y nombre', async () => {
    const item = await approved();
    const ids = async (query: string) =>
      items(await w.otroAlumno.get(`/legacy/items?${query}`)).map((i) => i.id);
    expect(await ids(`courseId=${w.smr.toString()}`)).toEqual([item.id]);
    const daw1 = await Course.findOne({ name: '1º DAW' });
    expect(await ids(`courseId=${String(daw1?._id)}`)).toEqual([]);
    expect(await ids('subject=ipe%20ii')).toEqual([item.id]);
    expect(await ids('q=LIBRO')).toEqual([item.id]);
    expect(await ids('q=l%C3%ADbro')).toEqual([item.id]);
    expect(await ids('q=calculadora')).toEqual([]);
    expect((await w.otroAlumno.get('/legacy/items?q[$ne]=x')).status).toBe(400);
  });

  it('pagina por orden de creación', async () => {
    await propose({ name: 'A' });
    await propose({ name: 'B' });
    await propose({ name: 'C' });
    const first = await w.admin.get('/legacy/items?limit=2');
    const page = first.body as { items: LegacyItemResponse[]; nextCursor: string };
    expect(page.items.map((i) => i.name)).toEqual(['A', 'B']);
    const second = await w.admin.get(`/legacy/items?limit=2&cursor=${page.nextCursor}`);
    expect(items(second).map((i) => i.name)).toEqual(['C']);
  });
});

describe('fotos sin metadatos', () => {
  it('se guardan sin GPS y las ve quien ve el objeto', async () => {
    const item = await propose();
    const up = await w.alumna.upload(
      `/legacy/items/${item.id}/photos`,
      jpegWithGps(),
      'image/jpeg',
    );
    expect(up.status).toBe(201);
    const [photoId] = (up.body as LegacyItemResponse).photoIds;

    const own = await w.alumna.get(`/legacy/photos/${String(photoId)}`).buffer(true);
    expect(own.status).toBe(200);
    expect(own.headers['content-type']).toBe('image/jpeg');
    expect(own.headers['x-content-type-options']).toBe('nosniff');
    const body = own.body as Buffer;
    expect(body.subarray(0, 2)).toEqual(Buffer.from([0xff, 0xd8]));
    expect(body.includes(Buffer.from('GPS'))).toBe(false);

    // Hasta que se aprueba, el resto del alumnado no la ve.
    expect((await w.otroAlumno.get(`/legacy/photos/${String(photoId)}`)).status).toBe(404);
    await w.tutorDaw2.post(`/legacy/items/${item.id}/approve`, { location: 'Biblioteca' });
    expect((await w.otroAlumno.get(`/legacy/photos/${String(photoId)}`)).status).toBe(200);
  });

  it('como mucho 3, con formato válido y de hasta 1 MB', async () => {
    const item = await propose();
    const path = `/legacy/items/${item.id}/photos`;
    for (let i = 0; i < 3; i += 1) {
      expect((await w.alumna.upload(path, jpegWithGps(i), 'image/jpeg')).status).toBe(201);
    }
    const fourth = await w.alumna.upload(path, jpegWithGps(), 'image/jpeg');
    expect([fourth.status, errorOf(fourth).code]).toEqual([409, 'PHOTO_LIMIT']);

    const other = await propose({ name: 'Calculadora' });
    const otherPath = `/legacy/items/${other.id}/photos`;
    const gif = await w.alumna.upload(otherPath, Buffer.from('GIF89a......'), 'image/jpeg');
    expect([gif.status, errorOf(gif).code]).toEqual([400, 'INVALID_IMAGE']);
    const asJson = await w.alumna.put(otherPath, { foto: 'base64' });
    expect([asJson.status, errorOf(asJson).code]).toEqual([400, 'INVALID_IMAGE']);
    const huge = await w.alumna.upload(otherPath, jpegWithGps(1024 * 1024), 'image/jpeg');
    expect(huge.status).toBe(413);
    expect((await w.otroAlumno.upload(otherPath, jpegWithGps(), 'image/jpeg')).status).toBe(404);
    expect((await w.profe.upload(otherPath, jpegWithGps(), 'image/jpeg')).status).toBe(403);
  });

  it('se quitan, y el donante ya no las cambia una vez aprobado', async () => {
    const item = await propose();
    const path = `/legacy/items/${item.id}/photos`;
    const up = await w.alumna.upload(path, jpegWithGps(), 'image/jpeg');
    const [photoId] = (up.body as LegacyItemResponse).photoIds;
    const removed = await w.alumna.delete(`${path}/${String(photoId)}`);
    expect((removed.body as LegacyItemResponse).photoIds).toEqual([]);
    expect(await LegacyPhoto.countDocuments()).toBe(0);
    expect((await w.alumna.delete(`${path}/${String(photoId)}`)).status).toBe(404);

    await w.tutorDaw2.post(`/legacy/items/${item.id}/approve`, { location: 'Biblioteca' });
    expect((await w.alumna.upload(path, jpegWithGps(), 'image/jpeg')).status).toBe(403);
    expect((await w.tutorDaw2.upload(path, jpegWithGps(), 'image/jpeg')).status).toBe(201);
    await w.admin.post(`/legacy/items/${item.id}/retire`, { reason: 'Perdido' });
    expect((await w.tutorDaw2.upload(path, jpegWithGps(), 'image/jpeg')).status).toBe(409);
  });

  it('una foto que no es de ese objeto no se sirve ni se borra', async () => {
    const a = await propose({ name: 'A' });
    const b = await propose({ name: 'B' });
    const up = await w.alumna.upload(`/legacy/items/${a.id}/photos`, jpegWithGps(), 'image/jpeg');
    const [photoId] = (up.body as LegacyItemResponse).photoIds;
    expect((await w.alumna.delete(`/legacy/items/${b.id}/photos/${String(photoId)}`)).status).toBe(
      404,
    );
    await LegacyItem.updateOne({ _id: a.id }, { $set: { photoIds: [] } });
    expect((await w.alumna.get(`/legacy/photos/${String(photoId)}`)).status).toBe(404);
    expect((await w.alumna.get('/legacy/photos/665f0000000000000000ffff')).status).toBe(404);
  });
});

describe('responsables de Legado', () => {
  it('los nombran la administración y la jefatura, y gestionan cualquier objeto', async () => {
    const item = await propose();
    const path = `/teachers/${w.profeId.toString()}/legacy-manager`;
    expect((await w.profe.put(path)).status).toBe(403);
    const granted = await w.jefa.put(path);
    expect(granted.status).toBe(200);
    expect(granted.body).toMatchObject({ legacyManager: true, headOfStudies: false });
    expect(((await w.profe.get('/auth/me')).body as { user: unknown }).user).toMatchObject({
      legacyManager: true,
    });
    const res = await w.profe.post(`/legacy/items/${item.id}/approve`, { location: 'Biblioteca' });
    expect(res.status).toBe(200);

    expect((await w.admin.delete(path)).body).toMatchObject({ legacyManager: false });
    const after = await w.profe.post(`/legacy/items/${item.id}/retire`, { reason: 'x' });
    expect(after.status).toBe(403);
  });
});
