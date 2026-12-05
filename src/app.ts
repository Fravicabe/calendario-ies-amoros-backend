import express from 'express';
import { loadEnv } from './config/env.js';
import { createApp } from './create-app.js';
import { createLogger } from './lib/logger.js';

// Punto de entrada de Vercel: valida el entorno al arrancar y exporta la app.
// Si falta una variable, la función falla al iniciar y no atiende peticiones.
const env = loadEnv();
const logger = createLogger({ level: env.LOG_LEVEL });

// Vercel detecta el punto de entrada buscando `express` en este mismo archivo, por eso
// la instancia se crea aquí y se pasa a createApp.
export const app = createApp({ logger, app: express() });
export default app;
