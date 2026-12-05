import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/lib/errors.js';
import { parseIdParam, toObjectIds, uniqueIds } from '../../src/lib/ids.js';
import { eq, isDuplicateKeyError } from '../../src/lib/mongo.js';
import { afterCursor, pageQuery, toPage } from '../../src/lib/pagination.js';

const ID = '665f1c2a9b1e8a0012345678';

describe('identificadores', () => {
  it('acepta un ObjectId válido en la ruta', () => {
    expect(parseIdParam(ID).toString()).toBe(ID);
  });

  it.each([undefined, '', 'abc', `${ID}0`, '665f1c2a9b1e8a001234567z', { $ne: null }])(
    'un identificador con formato incorrecto (%o) responde 404 con el código indicado',
    (value) => {
      expect(() => parseIdParam(value, 'COURSE_NOT_FOUND')).toThrow(AppError);
      try {
        parseIdParam(value, 'COURSE_NOT_FOUND');
      } catch (error) {
        expect(error).toMatchObject({ status: 404, code: 'COURSE_NOT_FOUND' });
      }
    },
  );

  it('quita repetidos sin distinguir mayúsculas', () => {
    expect(uniqueIds([ID, ID.toUpperCase(), ID])).toEqual([ID]);
    expect(toObjectIds([ID, ID])).toHaveLength(1);
  });
});

describe('paginación', () => {
  const docs = [1, 2, 3].map(() => ({ _id: new Types.ObjectId() }));

  it('límite 50 por defecto y máximo 100', () => {
    expect(pageQuery.parse({})).toEqual({ limit: 50 });
    expect(pageQuery.parse({ limit: '100' }).limit).toBe(100);
    expect(pageQuery.safeParse({ limit: '101' }).success).toBe(false);
    expect(pageQuery.safeParse({ limit: '0' }).success).toBe(false);
    expect(pageQuery.safeParse({ cursor: 'no-es-un-id' }).success).toBe(false);
  });

  it('si sobra un documento hay página siguiente y el cursor es el último devuelto', () => {
    const page = toPage(docs, 2, (d) => d._id.toString());
    expect(page.items).toHaveLength(2);
    expect(page.nextCursor).toBe(docs[1]?._id.toString());
  });

  it('sin documentos de más, no hay página siguiente', () => {
    expect(toPage(docs, 3, (d) => d._id).nextCursor).toBeNull();
    expect(toPage([], 3, (d) => d).nextCursor).toBeNull();
  });

  it('el cursor filtra por _id mayor que el indicado', () => {
    expect(afterCursor(undefined)).toEqual({});
    expect(Object.keys(afterCursor(ID))).toEqual(['_id']);
  });
});

describe('consultas a MongoDB', () => {
  it('eq compara por igualdad explícita', () => {
    expect(eq('2026-2027')).toMatchObject({ $eq: '2026-2027' });
  });

  it('reconoce la clave duplicada (11000) y nada más', () => {
    expect(isDuplicateKeyError({ code: 11000 })).toBe(true);
    expect(isDuplicateKeyError({ code: 121 })).toBe(false);
    expect(isDuplicateKeyError(new Error('x'))).toBe(false);
    expect(isDuplicateKeyError(null)).toBe(false);
  });
});
