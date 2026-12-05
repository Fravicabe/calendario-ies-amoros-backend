import { trusted } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RateLimit } from '../../src/lib/rate-limit.model.js';
import { Session } from '../../src/modules/auth/session.model.js';
import { SettingsChange } from '../../src/modules/settings/history.model.js';
import { DEFAULT_SETTINGS, Settings } from '../../src/modules/settings/model.js';
import { getLimits, updateSettings } from '../../src/modules/settings/service.js';
import { User } from '../../src/modules/users/model.js';
import { buildApi, clientFor, errorOf, newUser } from '../helpers/api.js';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

// Solo datos inventados.
const { app } = buildApi();

interface SettingsBody {
  maxExamsPerWeek: number;
  maxExamsPerDay: number;
  maxItemsPerDay: number;
  maxActiveLoans: number;
  lastChange: {
    at: string;
    changedBy: { id: string; name: string } | null;
    changes: { field: string; from: number; to: number }[];
  } | null;
}

beforeAll(async () => {
  await startTestDb();
  await Promise.all([
    User.syncIndexes(),
    Session.syncIndexes(),
    Settings.syncIndexes(),
    RateLimit.syncIndexes(),
  ]);
}, 120_000);
afterAll(stopTestDb);
beforeEach(clearTestDb);

async function asAdmin(name = 'Jefa de Estudios Inventada') {
  const user = await newUser('admin', name);
  return { user, client: await clientFor(app, user) };
}

describe('GET /settings', () => {
  it('sin documento, devuelve los valores por defecto y lo crea una sola vez', async () => {
    const { client } = await asAdmin();
    const res = await client.get('/settings');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...DEFAULT_SETTINGS, lastChange: null });
    await client.get('/settings');
    expect(await Settings.countDocuments()).toBe(1);
  });

  it('dos lecturas simultáneas no crean dos documentos', async () => {
    const results = await Promise.all([getLimits(), getLimits(), getLimits()]);
    for (const limits of results) expect(limits).toEqual(DEFAULT_SETTINGS);
    expect(await Settings.countDocuments()).toBe(1);
  });

  it('solo la administración', async () => {
    for (const role of ['teacher', 'student'] as const) {
      const client = await clientFor(app, await newUser(role));
      expect((await client.get('/settings')).status).toBe(403);
      expect((await client.patch('/settings', { maxExamsPerWeek: 4 })).status).toBe(403);
      expect((await client.post('/settings/undo')).status).toBe(403);
    }
    const anonymous = await clientFor(app);
    expect((await anonymous.get('/settings')).status).toBe(401);
  });
});

describe('PATCH /settings', () => {
  it('cambia los límites y deja constancia de quién y qué', async () => {
    const { user, client } = await asAdmin();
    const res = await client.patch('/settings', { maxExamsPerWeek: 4, maxActiveLoans: 3 });
    expect(res.status).toBe(200);
    const body = res.body as SettingsBody;
    expect(body).toMatchObject({ maxExamsPerWeek: 4, maxExamsPerDay: 2, maxActiveLoans: 3 });
    // Solo se registra lo que cambia de verdad.
    expect(body.lastChange?.changes).toEqual([{ field: 'maxExamsPerWeek', from: 3, to: 4 }]);
    expect(body.lastChange?.changedBy).toEqual({
      id: user._id.toString(),
      name: 'Jefa de Estudios Inventada',
    });
    expect((await Settings.findOne())?.updatedBy?.toString()).toBe(user._id.toString());
  });

  it('sin cambios reales no se guarda nada en el historial', async () => {
    const { client } = await asAdmin();
    const res = await client.patch('/settings', { maxExamsPerWeek: 3 });
    expect(res.status).toBe(200);
    expect(await SettingsChange.countDocuments()).toBe(0);
  });

  it.each([
    [{ maxExamsPerWeek: 0 }],
    [{ maxExamsPerDay: 11 }],
    [{ maxActiveLoans: -1 }],
    [{ maxItemsPerDay: 2.5 }],
    [{ maxItemsPerDay: '4' }],
    [{}],
    [{ key: 'otro' }],
    [{ updatedBy: '665f1c2a9b1e8a0012345678' }],
  ])('rechaza %o → 400', async (body) => {
    const { client } = await asAdmin();
    const res = await client.patch('/settings', body);
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('VALIDATION_ERROR');
  });

  it.each([
    [
      'más exámenes por día que por semana',
      { maxExamsPerWeek: 2, maxExamsPerDay: 3, maxItemsPerDay: 5 },
    ],
    ['más exámenes por día que elementos por día', { maxExamsPerWeek: 5, maxExamsPerDay: 4 }],
  ])('rechaza límites incoherentes: %s', async (_c, body) => {
    const { client } = await asAdmin();
    const res = await client.patch('/settings', body);
    expect(res.status).toBe(400);
    expect(errorOf(res).code).toBe('INCONSISTENT_LIMITS');
  });

  it('no pisa el cambio que otra persona hizo a la vez → 409 SETTINGS_CHANGED', async () => {
    const { user } = await asAdmin();
    await getLimits();
    // Simula que otra persona cambia el valor entre la lectura y la escritura.
    const original = Settings.findOneAndUpdate.bind(Settings);
    let first = true;
    const spy = (...args: Parameters<typeof original>) => {
      if (first && args[1] && Object.keys(args[1]).includes('$set')) {
        first = false;
        return Settings.updateOne({ key: 'global' }, { maxExamsPerWeek: 5 }).then(() =>
          original(...args),
        );
      }
      return original(...args);
    };
    Settings.findOneAndUpdate = spy as typeof Settings.findOneAndUpdate;
    try {
      await expect(updateSettings({ maxExamsPerWeek: 4 }, user._id)).rejects.toMatchObject({
        status: 409,
        code: 'SETTINGS_CHANGED',
      });
    } finally {
      Settings.findOneAndUpdate = original;
    }
    expect((await getLimits()).maxExamsPerWeek).toBe(5);
    expect(await SettingsChange.countDocuments()).toBe(0);
  });
});

describe('POST /settings/undo', () => {
  it('deshace los cambios uno a uno, del último al primero', async () => {
    const { client } = await asAdmin();
    await client.patch('/settings', { maxExamsPerWeek: 4 });
    await client.patch('/settings', { maxExamsPerDay: 3, maxItemsPerDay: 5 });

    let res = await client.post('/settings/undo');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ maxExamsPerWeek: 4, maxExamsPerDay: 2, maxItemsPerDay: 3 });
    expect((res.body as SettingsBody).lastChange?.changes).toEqual([
      { field: 'maxExamsPerWeek', from: 3, to: 4 },
    ]);

    res = await client.post('/settings/undo');
    expect(res.body).toEqual({ ...DEFAULT_SETTINGS, lastChange: null });

    res = await client.post('/settings/undo');
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('NOTHING_TO_UNDO');
  });

  it('dos clics a la vez nunca deshacen el mismo cambio dos veces', async () => {
    const { client } = await asAdmin();
    await client.patch('/settings', { maxExamsPerWeek: 4 });
    await client.patch('/settings', { maxExamsPerWeek: 5 });
    const results = await Promise.all([
      client.post('/settings/undo'),
      client.post('/settings/undo'),
    ]);
    const ok = results.filter((r) => r.status === 200).length;
    // Según el orden, se deshacen los dos o uno; el otro recibe 409 y no cambia nada.
    for (const r of results) expect([200, 409]).toContain(r.status);
    expect(ok).toBeGreaterThan(0);
    expect(await SettingsChange.countDocuments({ undoneAt: trusted({ $ne: null }) })).toBe(ok);
    expect((await getLimits()).maxExamsPerWeek).toBe(ok === 2 ? 3 : 4);
  });

  it('si los valores ya no son los que dejó el cambio, no se restauran → 409', async () => {
    const { client } = await asAdmin();
    await client.patch('/settings', { maxExamsPerWeek: 4 });
    await Settings.updateOne({ key: 'global' }, { maxExamsPerWeek: 6 });
    const res = await client.post('/settings/undo');
    expect(res.status).toBe(409);
    expect(errorOf(res).code).toBe('SETTINGS_CHANGED');
    expect((await getLimits()).maxExamsPerWeek).toBe(6);
    // El cambio sigue disponible para deshacer.
    expect(await SettingsChange.countDocuments({ undoneAt: null })).toBe(1);
  });

  it('si la persona que hizo el cambio ya no existe, se muestra sin nombre', async () => {
    const { user, client } = await asAdmin();
    await client.patch('/settings', { maxActiveLoans: 5 });
    const other = await asAdmin('Otra Persona Inventada');
    await User.deleteOne({ _id: user._id });
    const res = await other.client.get('/settings');
    expect((res.body as SettingsBody).lastChange?.changedBy).toBeNull();
  });
});
