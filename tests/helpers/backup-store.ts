import type { BackupStore, StoredBackup } from '../../src/modules/backup/store.js';

/** Almacén de copias en memoria para los tests. */
export class MemoryBackupStore implements BackupStore {
  readonly files = new Map<string, Buffer>();

  put(pathname: string, body: Buffer): Promise<void> {
    this.files.set(pathname, body);
    return Promise.resolve();
  }

  list(prefix: string): Promise<StoredBackup[]> {
    return Promise.resolve(
      [...this.files.keys()]
        .filter((p) => p.startsWith(prefix))
        .map((pathname) => ({ pathname, uploadedAt: new Date() })),
    );
  }

  delete(pathnames: string[]): Promise<void> {
    for (const p of pathnames) this.files.delete(p);
    return Promise.resolve();
  }
}
