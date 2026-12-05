import { z } from '../../lib/zod.js';
import { SETTINGS_RANGES, type SettingKey } from './model.js';

const DESCRIPTIONS: Record<SettingKey, string> = {
  maxExamsPerWeek: 'Exámenes por semana en un curso antes de avisar.',
  maxExamsPerDay: 'Exámenes en un mismo día antes de avisar.',
  maxItemsPerDay: 'Exámenes y entregas juntos en un mismo día antes de avisar.',
  maxActiveLoans: 'Préstamos de Legado que un alumno puede tener a la vez.',
};

const limit = (key: SettingKey) =>
  z
    .number()
    .int()
    .min(SETTINGS_RANGES[key].min)
    .max(SETTINGS_RANGES[key].max)
    .openapi({ description: DESCRIPTIONS[key] });

const limits = {
  maxExamsPerWeek: limit('maxExamsPerWeek'),
  maxExamsPerDay: limit('maxExamsPerDay'),
  maxItemsPerDay: limit('maxItemsPerDay'),
  maxActiveLoans: limit('maxActiveLoans'),
};

const settingKey = z.enum([
  'maxExamsPerWeek',
  'maxExamsPerDay',
  'maxItemsPerDay',
  'maxActiveLoans',
]);

export const settingsChangeResponse = z
  .object({
    at: z.iso.datetime(),
    changedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
    changes: z.array(z.object({ field: settingKey, from: z.number(), to: z.number() })),
  })
  .openapi('SettingsChange');

export const settingsResponse = z
  .object({
    ...limits,
    lastChange: settingsChangeResponse.nullable().openapi({
      description: 'Último cambio que se puede deshacer, o `null` si no hay ninguno.',
    }),
  })
  .openapi('Settings');

export const updateSettingsBody = z
  .strictObject({
    maxExamsPerWeek: limits.maxExamsPerWeek.optional(),
    maxExamsPerDay: limits.maxExamsPerDay.optional(),
    maxItemsPerDay: limits.maxItemsPerDay.optional(),
    maxActiveLoans: limits.maxActiveLoans.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, { error: 'Nada que cambiar' })
  .openapi('UpdateSettingsRequest');

export type SettingsResponse = z.infer<typeof settingsResponse>;
export type UpdateSettingsInput = z.infer<typeof updateSettingsBody>;
