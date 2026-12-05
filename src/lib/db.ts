import mongoose from 'mongoose';

/** Lo mínimo que necesitamos de Mongoose; permite probar la caché sin base de datos. */
export interface MongooseLike {
  set: (key: 'sanitizeFilter' | 'strictQuery', value: boolean) => unknown;
  connect: (uri: string, options: mongoose.ConnectOptions) => Promise<unknown>;
  disconnect: () => Promise<void>;
}

/**
 * En Vercel, varias peticiones comparten la misma instancia de la función. Guardamos la
 * promesa de conexión fuera de la función para reutilizarla y no abrir una conexión por petición
 * (el plan gratuito de Atlas admite 500 conexiones).
 */
const cache = globalThis as unknown as { __dbConnection?: Promise<unknown> | undefined };

const CONNECT_OPTIONS: mongoose.ConnectOptions = {
  maxPoolSize: 5,
  serverSelectionTimeoutMS: 5000,
  // Sin buffer: si no hay conexión, falla enseguida en lugar de colgar la petición.
  bufferCommands: false,
};

export async function connectDb(uri: string, driver: MongooseLike = mongoose): Promise<void> {
  // Defensa contra inyección NoSQL: un objeto con operadores ($ne, $gt...) recibido del
  // cliente se trata como valor literal en los filtros, no como operador.
  driver.set('sanitizeFilter', true);
  driver.set('strictQuery', true);

  cache.__dbConnection ??= driver.connect(uri, CONNECT_OPTIONS).catch((error: unknown) => {
    // Si falla, la próxima petición lo reintenta en lugar de quedarse con el error guardado.
    cache.__dbConnection = undefined;
    throw error;
  });
  await cache.__dbConnection;
}

export async function disconnectDb(driver: MongooseLike = mongoose): Promise<void> {
  cache.__dbConnection = undefined;
  await driver.disconnect();
}
