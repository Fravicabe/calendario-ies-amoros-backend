import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { connectDb, disconnectDb } from '../../src/lib/db.js';

let server: MongoMemoryServer | undefined;

/** Arranca un MongoDB real en memoria y conecta Mongoose. Usar en `beforeAll`. */
export async function startTestDb(): Promise<void> {
  server = await MongoMemoryServer.create();
  await connectDb(server.getUri('calendario-test'));
}

/** Vacía todas las colecciones. Usar en `beforeEach` para tests independientes. */
export async function clearTestDb(): Promise<void> {
  const collections = await mongoose.connection.listCollections();
  await Promise.all(collections.map((c) => mongoose.connection.collection(c.name).deleteMany({})));
}

/** Cierra la conexión y apaga el servidor. Usar en `afterAll`. */
export async function stopTestDb(): Promise<void> {
  await disconnectDb();
  await server?.stop();
  server = undefined;
}
