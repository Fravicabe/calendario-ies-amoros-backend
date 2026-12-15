import { z } from 'zod';

/** Error de configuración: lista las variables incorrectas, nunca sus valores. */
export class EnvError extends Error {
  constructor(public readonly problems: readonly string[]) {
    super(`Configuración de entorno inválida:\n${problems.map((p) => `- ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

/** Una variable opcional vacía (`SMTP_FROM=`) cuenta como ausente. */
const optional = <T extends z.ZodType>(type: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), type.optional());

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
    /**
     * Dirección del remitente (From). Obligatoria con Brevo y similares, donde SMTP_USER es un
     * login (xxx@smtp-brevo.com) y no un buzón: debe ser un remitente verificado en el proveedor.
     * Si falta, se usa SMTP_USER (Gmail).
     */
    SMTP_FROM: optional(z.email('debe ser una dirección de correo')),
    /** 465 (TLS directo) por defecto; 587 o 2525 usan STARTTLS obligatorio. */
    SMTP_PORT: optional(z.coerce.number().int().min(1).max(65535)),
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
