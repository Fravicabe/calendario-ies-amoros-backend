import { generateToken } from '../lib/crypto.js';
import { connectDb, disconnectDb } from '../lib/db.js';
import { SEED_USERS } from './data.js';
import { isLocalMongoUri, seedDatabase } from './seed.js';

// npm run seed: carga el centro inventado en la base de datos de MONGODB_URI.
const uri = process.env.MONGODB_URI;
if (!uri) throw new Error('Falta MONGODB_URI');
if (process.env.NODE_ENV === 'production' || !isLocalMongoUri(uri)) {
  throw new Error(
    'El seed solo se ejecuta contra una base de datos local (localhost). ' +
      'Nunca lo apuntes a Atlas ni a producción.',
  );
}

const password = process.env.SEED_PASSWORD ?? generateToken(12);
await connectDb(uri);
const result = await seedDatabase(password);
await disconnectDb();

process.stdout.write(
  `Datos de prueba cargados: ${JSON.stringify(result)}\n` +
    `Contraseña de todas las cuentas: ${password}\n` +
    `Cuentas: ${SEED_USERS.map((u) => u.email).join(', ')}\n`,
);
