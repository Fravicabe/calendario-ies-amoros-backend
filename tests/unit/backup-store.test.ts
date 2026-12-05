import { beforeEach, describe, expect, it, vi } from 'vitest';

const blob = vi.hoisted(() => ({
  put: vi.fn(() => Promise.resolve({})),
  list: vi.fn(() =>
    Promise.resolve({
      blobs: [{ pathname: 'backups/calendario-2026-11-01.json.gz', uploadedAt: new Date(0) }],
    }),
  ),
  del: vi.fn(() => Promise.resolve()),
}));
vi.mock('@vercel/blob', () => blob);

const { createBlobBackupStore } = await import('../../src/modules/backup/store.js');

beforeEach(() => {
  vi.clearAllMocks();
});

describe('createBlobBackupStore', () => {
  it('sube siempre en privado y sobrescribe la copia del mismo día', async () => {
    await createBlobBackupStore().put('backups/x.json.gz', Buffer.from('datos'));
    expect(blob.put).toHaveBeenCalledWith('backups/x.json.gz', Buffer.from('datos'), {
      access: 'private',
      contentType: 'application/gzip',
      addRandomSuffix: false,
      allowOverwrite: true,
    });
  });

  it('lista por prefijo y borra solo lo indicado', async () => {
    const store = createBlobBackupStore();
    expect(await store.list('backups/')).toEqual([
      { pathname: 'backups/calendario-2026-11-01.json.gz', uploadedAt: new Date(0) },
    ]);
    await store.delete([]);
    expect(blob.del).not.toHaveBeenCalled();
    await store.delete(['a', 'b']);
    expect(blob.del).toHaveBeenCalledWith(['a', 'b']);
  });
});
