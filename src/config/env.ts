import { z } from 'zod';

/** Error de configuración: lista las variables incorrectas, nunca sus valores. */
export class EnvError extends Error {
  constructor(public readonly problems: readonly string[]) {
    super(`Configuración de entorno inválida:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

const secret = z.string().min(32, 'debe tener al menos 32 caracteres');

const schema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z
      .string()
      .regex(/^mongodb(\+srv)?:\/\//, 'debe empezar por mongodb:// o mongodb+srv://'),
    APP_ORIGIN: z.url().refine((v) => URL.canParse(v) && new URL(v).origin === v, {
      error: 'debe ser solo el origen, sin ruta',
    }),
    SESSION_PEPPER: secret,
    SMTP_HOST: z.string().min(1),
    SMTP_USER: z.string().min(1),
    SMTP_PASS: z.string().min(1),
    CRON_SECRET: secret,
    /** Solo para crear la primera cuenta de administración. Se puede quitar después. */
    SETUP_SECRET: secret.optional(),
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.APP_ORIGIN.startsWith('https://'), {
    path: ['APP_ORIGIN'],
    error: 'debe usar https en producción',
  });

export type Env = z.infer<typeof schema>;

/** Valida las variables de entorno. Lanza `EnvError` si falta o sobra algo. */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((i) => `${i.path.join('.') || '(general)'}: ${i.message}`),
    );
  }
  return result.data;
}
