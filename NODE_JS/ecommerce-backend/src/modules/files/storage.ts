import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';

/**
 * File storage behind a small interface. Today it writes to local folders. Tomorrow it can be S3 or Cloudflare R2,
 * and callers do not change: they only ever deal with keys such as "products/<id>/<uuid>.webp".
 *
 * Folder layout (under STORAGE_DIR):
 *   uploads/   public files, served read-only at /uploads (product images, avatars)
 *   private/   files that need an authorization check before they are sent (invoices)
 *   outbox/    development-only copies of emails and SMS
 */

export interface StorageDriver {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  /** Turns a key into a path inside the root. Rejects anything that tries to escape it (path traversal). */
  private resolve(key: string): string {
    const normalized = path.posix.normalize(key);
    if (normalized.startsWith('/') || normalized.startsWith('..') || normalized.includes('\0')) {
      throw new Error(`invalid storage key: ${key}`);
    }
    const full = path.resolve(this.root, normalized);
    if (!full.startsWith(this.root + path.sep)) {
      throw new Error(`storage key escapes the storage root: ${key}`);
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const file = this.resolve(key);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, data);
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.resolve(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.resolve(key), { force: true });
  }
}

export const storageRoot = path.resolve(env.STORAGE_DIR);
export const publicUploadsDir = path.join(storageRoot, 'uploads');
export const outboxDir = path.join(storageRoot, 'outbox');

export const publicStorage: StorageDriver = new LocalStorageDriver(publicUploadsDir);
export const privateStorage: StorageDriver = new LocalStorageDriver(path.join(storageRoot, 'private'));

/** Public URL for a file in the public uploads folder. */
export function publicUrlFor(key: string): string {
  return `/uploads/${key}`;
}
