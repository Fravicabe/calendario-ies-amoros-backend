import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/mongo.js';

const Usuario = mongoose.model('UsuarioDePrueba', new mongoose.Schema({ correo: String }));

describe('MongoDB en memoria', () => {
  beforeAll(startTestDb, 120_000);
  afterAll(stopTestDb);
  beforeEach(clearTestDb);

  it('guarda y lee datos', async () => {
    await Usuario.create({ correo: 'alumno.inventado@example.test' });
    expect(await Usuario.countDocuments()).toBe(1);
  });

  it('cada test empieza con la base vacía', async () => {
    expect(await Usuario.countDocuments()).toBe(0);
  });

  it('bloquea la inyección NoSQL: un operador enviado por el cliente no filtra', async () => {
    await Usuario.create({ correo: 'alumno.inventado@example.test' });
    // Un atacante envía {"correo": {"$ne": null}} para saltarse la comprobación.
    // Con sanitizeFilter el objeto se trata como un valor literal ($eq), que no es un
    // texto válido: la consulta se rechaza y nunca devuelve el documento.
    const hostil = JSON.parse('{"correo": {"$ne": null}}') as Record<string, unknown>;
    await expect(Usuario.findOne(hostil)).rejects.toThrow(/Cast to string failed/);
  });
});
