import { Error as MongooseError } from 'mongoose';

/** Ejecuta la validación completa (incluidos los hooks) y devuelve los campos con error. */
export async function invalidFields(doc: { validate: () => Promise<void> }): Promise<string[]> {
  try {
    await doc.validate();
    return [];
  } catch (error) {
    if (error instanceof MongooseError.ValidationError) return Object.keys(error.errors);
    throw error;
  }
}
