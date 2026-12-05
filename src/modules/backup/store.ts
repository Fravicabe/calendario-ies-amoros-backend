import { del, list, put } from '@vercel/blob';

export interface StoredBackup {
  pathname: string;
  uploadedAt: Date;
}

/** Dónde se guardan las copias. La implementación de Vercel Blob se puede sustituir. */
export interface BackupStore {
  put(pathname: string, body: Buffer): Promise<void>;
  list(prefix: string): Promise<StoredBackup[]>;
  delete(pathnames: string[]): Promise<void>;
}

/**
 * Vercel Blob **privado**: sin acceso público, ni siquiera con la URL. Al ejecutarse en
 * Vercel con el almacén conectado al proyecto, el SDK se autentica solo con OIDC: no hay
 * ningún secreto que configurar.
 */
export function createBlobBackupStore(): BackupStore {
  return {
    async put(pathname, body) {
      await put(pathname, body, {
        access: 'private',
        contentType: 'application/gzip',
        // Repetir la copia el mismo día la sobrescribe.
        addRandomSuffix: false,
        allowOverwrite: true,
      });
    },
    async list(prefix) {
      const result = await list({ prefix, limit: 1000 });
      return result.blobs.map((b) => ({ pathname: b.pathname, uploadedAt: b.uploadedAt }));
    },
    async delete(pathnames) {
      if (pathnames.length > 0) await del(pathnames);
    },
  };
}
