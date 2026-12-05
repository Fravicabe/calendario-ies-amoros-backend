import type { Types } from 'mongoose';
import { AppError } from '../../lib/errors.js';
import { isDuplicateKeyError } from '../../lib/mongo.js';
import { User } from '../users/model.js';
import { SettingsChange } from './history.model.js';
import { SETTING_KEYS, Settings, type SettingKey } from './model.js';
import type { SettingsResponse, UpdateSettingsInput } from './schemas.js';

export type Limits = Record<SettingKey, number>;

const pickLimits = (doc: Limits): Limits =>
  Object.fromEntries(SETTING_KEYS.map((key) => [key, doc[key]])) as Limits;

/**
 * Límites vigentes. Si aún no hay documento se crea con los valores por defecto; si dos
 * peticiones lo crean a la vez, el índice único deja pasar solo una y la otra lo relee.
 */
export async function getLimits(): Promise<Limits> {
  try {
    const doc = await Settings.findOneAndUpdate(
      { key: 'global' },
      {},
      { upsert: true, setDefaultsOnInsert: true, returnDocument: 'after', lean: true },
    );
    if (doc) return pickLimits(doc);
  } catch (error) {
    if (!isDuplicateKeyError(error)) throw error;
  }
  const doc = await Settings.findOne({ key: 'global' }).lean();
  if (!doc) throw new Error('No se pudieron leer los límites');
  return pickLimits(doc);
}

/**
 * Los exámenes de un día no pueden superar los de la semana ni el total de elementos del
 * día: el aviso no tendría sentido y la jefatura no entendería por qué salta.
 */
function assertConsistent(limits: Limits): void {
  if (
    limits.maxExamsPerDay > limits.maxExamsPerWeek ||
    limits.maxExamsPerDay > limits.maxItemsPerDay
  ) {
    throw new AppError(
      400,
      'INCONSISTENT_LIMITS',
      'Los exámenes por día no pueden ser más que los exámenes por semana ni que el total de exámenes y entregas por día',
    );
  }
}

/** Límites y último cambio que se puede deshacer, para el panel de administración. */
export async function getSettingsView(): Promise<SettingsResponse> {
  const [limits, last] = await Promise.all([
    getLimits(),
    SettingsChange.findOne({ undoneAt: null }).sort({ at: -1, _id: -1 }).lean(),
  ]);
  if (!last) return { ...limits, lastChange: null };
  const author = await User.findById(last.changedBy, { name: 1 }).lean();
  return {
    ...limits,
    lastChange: {
      at: last.at.toISOString(),
      changedBy: author ? { id: author._id.toString(), name: author.name } : null,
      changes: last.changes.map((c) => ({
        field: c.field as SettingKey,
        from: c.from,
        to: c.to,
      })),
    },
  };
}

const changedByOther = () =>
  new AppError(
    409,
    'SETTINGS_CHANGED',
    'Otra persona acaba de cambiar los límites. Revisa los valores y vuelve a intentarlo',
  );

/**
 * Cambia los límites y guarda el cambio en el historial. Solo se aplica si los valores no
 * han cambiado desde que se leyeron, para no pisar el cambio de otra persona.
 */
export async function updateSettings(
  input: UpdateSettingsInput,
  changedBy: Types.ObjectId,
  now: Date = new Date(),
): Promise<SettingsResponse> {
  const current = await getLimits();
  const next: Limits = { ...current };
  for (const key of SETTING_KEYS) next[key] = input[key] ?? current[key];
  assertConsistent(next);

  const changes = SETTING_KEYS.filter((key) => next[key] !== current[key]).map((field) => ({
    field,
    from: current[field],
    to: next[field],
  }));
  if (changes.length === 0) return getSettingsView();

  const unchanged = Object.fromEntries(changes.map((c) => [c.field, c.from]));
  const updated = await Settings.findOneAndUpdate(
    { key: 'global', ...unchanged },
    { $set: { ...Object.fromEntries(changes.map((c) => [c.field, c.to])), updatedBy: changedBy } },
    { runValidators: true },
  );
  if (!updated) throw changedByOther();

  await SettingsChange.create({ changedBy, changes, at: now });
  return getSettingsView();
}

/**
 * Deshace el último cambio que aún no se haya deshecho. Se puede repetir para ir más
 * atrás. El cambio se reserva en una sola operación, así que dos clics seguidos nunca
 * deshacen el mismo cambio dos veces. Los valores solo se restauran si siguen siendo los
 * que dejó ese cambio; si no, se libera la reserva y se responde 409.
 */
export async function undoLastChange(
  undoneBy: Types.ObjectId,
  now: Date = new Date(),
): Promise<SettingsResponse> {
  const last = await SettingsChange.findOneAndUpdate(
    { undoneAt: null },
    { $set: { undoneAt: now, undoneBy } },
    { sort: { at: -1, _id: -1 } },
  );
  if (!last) throw new AppError(409, 'NOTHING_TO_UNDO', 'No hay ningún cambio que deshacer');

  const restored = await Settings.findOneAndUpdate(
    { key: 'global', ...Object.fromEntries(last.changes.map((c) => [c.field, c.to])) },
    {
      $set: {
        ...Object.fromEntries(last.changes.map((c) => [c.field, c.from])),
        updatedBy: undoneBy,
      },
    },
    { runValidators: true },
  );
  if (!restored) {
    await SettingsChange.updateOne(
      { _id: last._id },
      { $set: { undoneAt: null }, $unset: { undoneBy: 1 } },
    );
    throw changedByOther();
  }
  return getSettingsView();
}
