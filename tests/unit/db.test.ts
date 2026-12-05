import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { connectDb, disconnectDb, type MongooseLike } from '../../src/lib/db.js';

interface FakeDriver extends MongooseLike {
  set: Mock<MongooseLike['set']>;
  connect: Mock<MongooseLike['connect']>;
}

function fakeDriver(connect: MongooseLike['connect']): FakeDriver {
  return {
    set: vi.fn<MongooseLike['set']>(),
    connect: vi.fn(connect),
    disconnect: vi.fn(() => Promise.resolve()),
  };
}

describe('connectDb (sin base de datos real)', () => {
  afterEach(async () => {
    await disconnectDb(fakeDriver(() => Promise.resolve()));
  });

  it('activa sanitizeFilter y strictQuery', async () => {
    const driver = fakeDriver(() => Promise.resolve());
    await connectDb('mongodb://x/y', driver);
    expect(driver.set).toHaveBeenCalledWith('sanitizeFilter', true);
    expect(driver.set).toHaveBeenCalledWith('strictQuery', true);
  });

  it('reutiliza la conexión entre llamadas', async () => {
    const driver = fakeDriver(() => Promise.resolve());
    await Promise.all([connectDb('mongodb://x/y', driver), connectDb('mongodb://x/y', driver)]);
    await connectDb('mongodb://x/y', driver);
    expect(driver.connect).toHaveBeenCalledTimes(1);
  });

  it('usa un grupo de conexiones pequeño y falla rápido sin conexión', async () => {
    const driver = fakeDriver(() => Promise.resolve());
    await connectDb('mongodb://x/y', driver);
    expect(driver.connect).toHaveBeenCalledWith(
      'mongodb://x/y',
      expect.objectContaining({
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 5000,
        bufferCommands: false,
      }),
    );
  });

  it('si la conexión falla, la siguiente llamada reintenta', async () => {
    const driver = fakeDriver(() => Promise.reject(new Error('sin conexión')));
    await expect(connectDb('mongodb://x/y', driver)).rejects.toThrow('sin conexión');
    driver.connect.mockResolvedValueOnce(undefined);
    await connectDb('mongodb://x/y', driver);
    expect(driver.connect).toHaveBeenCalledTimes(2);
  });
});
