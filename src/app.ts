import { loadEnv } from './config/env.js';
import { createApp } from './create-app.js';
import { createLogger } from './lib/logger.js';

// Punto de entrada de Vercel: valida el entorno al arrancar y exporta la app.
// Si falta una variable, la función falla al iniciar y no atiende peticiones.
const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });

export const app = createApp({ logger });
export default app;
