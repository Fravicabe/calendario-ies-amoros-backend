import express from 'express';
import { loadEnv } from './config/env.js';
import { createApp } from './create-app.js';
import { connectDb } from './lib/db.js';
import { createLogger } from './lib/logger.js';
import { createSmtpMailer } from './lib/mailer.js';
import { createBlobBackupStore } from './modules/backup/store.js';
import { createApiRouter } from './routes.js';

// Punto de entrada de Vercel: valida el entorno al arrancar y exporta la app.
// Si falta una variable, la función falla al iniciar y no atiende peticiones.
const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });

// Vercel detecta el punto de entrada buscando `express` en este mismo archivo, por eso
// la instancia se crea aquí y se pasa a createApp.
const api = createApiRouter({
  pepper: env.SESSION_PEPPER,
  appOrigin: env.APP_ORIGIN,
  cronSecret: env.CRON_SECRET,
  setupSecret: env.SETUP_SECRET,
  backupStore: createBlobBackupStore(),
  fetch: globalThis.fetch,
  logger,
  mailer: createSmtpMailer({
    host: env.SMTP_HOST,
    user: env.SMTP_USER,
    pass: env.SMTP_PASS,
    from: env.SMTP_FROM,
    port: env.SMTP_PORT,
  }),
  connect: () => connectDb(env.MONGODB_URI),
});
export const app = createApp({ logger, app: express(), extraRoutes: api });
export default app;
