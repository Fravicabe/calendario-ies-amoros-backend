import { randomUUID } from 'node:crypto';
import express from 'express';
import type { ErrorRequestHandler, RequestHandler, Router } from 'express';
import * as helmetModule from 'helmet';
import type { HelmetOptions } from 'helmet';
import { Error as MongooseError } from 'mongoose';
import type { Logger } from 'pino';
import { pinoHttp } from 'pino-http';
import { AppError, errorBody } from './lib/errors.js';
import { redactRequest } from './lib/logger.js';
import { SERVICE_NAME } from './lib/version.js';

// `helmet` publica tipos distintos para ESM y CommonJS, y el compilador de Vercel interpreta
// su `default` como el módulo entero. En tiempo de ejecución `.default` es siempre la función
// (tanto en ESM como en CommonJS), así que fijamos el tipo a mano.
type Helmet = (options?: HelmetOptions) => RequestHandler;
const helmet = helmetModule.default as unknown as Helmet;

export interface AppDeps {
  logger: Logger;
  /** Instancia de Express sobre la que montar todo. Por defecto se crea una nueva. */
  app?: express.Express;
  /** Rutas adicionales montadas bajo /api/v1 (módulos y tests). */
  extraRoutes?: Router;
}

/** Tamaño máximo de un cuerpo JSON. Las entradas del calendario son pequeñas. */
const JSON_LIMIT = '100kb';

export function createApp({ logger, extraRoutes, app = express() }: AppDeps): express.Express {
  // Vercel pone un proxy delante: confiamos solo en ese salto para obtener la IP real.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      // Se ignora cualquier X-Request-Id del cliente para evitar inyección en los logs.
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      serializers: { req: redactRequest },
    }),
  );

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
      },
      strictTransportSecurity: { maxAge: 63072000, includeSubDomains: true, preload: true },
      crossOriginResourcePolicy: { policy: 'same-origin' },
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  const noStore: RequestHandler = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
  app.use(noStore);

  app.use(express.json({ limit: JSON_LIMIT }));

  const api = express.Router();
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: SERVICE_NAME });
  });
  if (extraRoutes) api.use(extraRoutes);
  app.use('/api/v1', api);

  app.use((_req, res) => {
    res.status(404).json(errorBody('NOT_FOUND', 'Recurso no encontrado'));
  });

  app.use(errorHandler(logger));
  return app;
}

/** Errores de body-parser: llevan `type` y un `status` 4xx. */
interface HttpParserError {
  type?: unknown;
  status?: unknown;
}

function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, _req, res, _next) => {
    if (err instanceof AppError) {
      res.set(err.headers);
      res.status(err.status).json(errorBody(err.code, err.message, err.details));
      return;
    }

    // Red de seguridad: los datos se validan con Zod antes, pero si algo llega al modelo y
    // no cumple sus reglas es un error del cliente, no un 500. No se devuelve el detalle.
    if (err instanceof MongooseError.ValidationError) {
      res.status(400).json(errorBody('VALIDATION_ERROR', 'Datos no válidos'));
      return;
    }

    const parserError = (typeof err === 'object' && err !== null ? err : {}) as HttpParserError;
    if (parserError.type === 'entity.parse.failed') {
      res.status(400).json(errorBody('INVALID_JSON', 'El cuerpo no es JSON válido'));
      return;
    }
    if (parserError.type === 'entity.too.large') {
      res.status(413).json(errorBody('PAYLOAD_TOO_LARGE', 'El cuerpo es demasiado grande'));
      return;
    }
    if (
      typeof parserError.status === 'number' &&
      parserError.status >= 400 &&
      parserError.status < 500
    ) {
      res.status(parserError.status).json(errorBody('BAD_REQUEST', 'Petición no válida'));
      return;
    }

    logger.error({ err }, 'Error no controlado');
    res.status(500).json(errorBody('INTERNAL_ERROR', 'Error interno del servidor'));
  };
}
