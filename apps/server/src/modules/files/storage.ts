import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AppError } from '../../core/errors.ts';

export interface StoredObject {
  key: string;
  sizeBytes: number;
  sha256: string;
  /** First bytes, for type sniffing. */
  head: Buffer;
}

/** Storage driver interface (docs/02-architecture.md §11); S3/Azure Blob come in V4. */
export interface StorageProvider {
  put(source: Readable, maxBytes: number): Promise<StoredObject>;
  open(key: string): Readable;
  remove(key: string): Promise<void>;
}

export class FileTooLargeError extends AppError {
  override readonly name = 'FileTooLargeError';
  constructor(maxBytes: number) {
    super(413, 'file_too_large', 'The file is too large', { maxBytes });
  }
}

const HEAD_BYTES = 512;
const KEY_PATTERN = /^\d{4}\/\d{2}\/[0-9a-f]{32}$/;

/**
 * Files on local disk under FILE_STORAGE_PATH (outside the web root), named by a random key
 * (`yyyy/mm/<128-bit hex>`): the user's file name is only metadata, so it can never pick a path.
 */
export class LocalStorage implements StorageProvider {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  async put(source: Readable, maxBytes: number): Promise<StoredObject> {
    const now = new Date();
    const key = `${String(now.getUTCFullYear())}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomBytes(16).toString('hex')}`;
    const path = this.pathOf(key);
    const partial = `${path}.part`;
    await mkdir(dirname(path), { recursive: true });

    const hash = createHash('sha256');
    const head: Buffer[] = [];
    let headLength = 0;
    let size = 0;
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        size += chunk.length;
        if (size > maxBytes) {
          callback(new FileTooLargeError(maxBytes));
          return;
        }
        hash.update(chunk);
        if (headLength < HEAD_BYTES) {
          head.push(chunk.subarray(0, HEAD_BYTES - headLength));
          headLength += Math.min(chunk.length, HEAD_BYTES - headLength);
        }
        callback(null, chunk);
      },
    });

    try {
      await pipeline(source, meter, createWriteStream(partial, { flags: 'wx' }));
      await rename(partial, path);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
    return { key, sizeBytes: size, sha256: hash.digest('hex'), head: Buffer.concat(head) };
  }

  open(key: string): Readable {
    return createReadStream(this.pathOf(key));
  }

  async remove(key: string): Promise<void> {
    await rm(this.pathOf(key), { force: true });
  }

  private pathOf(key: string): string {
    // Keys come from our DB, but check anyway: never let a key leave the storage root.
    if (!KEY_PATTERN.test(key)) throw new Error('Invalid storage key');
    return join(this.root, ...key.split('/'));
  }
}
