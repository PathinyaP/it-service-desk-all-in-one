import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import type { ReadinessCheck } from './routes.ts';

/** Ready only if the file storage directory exists (created on demand) and is writable. */
export function storageReadinessCheck(path: string): ReadinessCheck {
  return async () => {
    try {
      await mkdir(path, { recursive: true });
      await access(path, constants.W_OK);
    } catch {
      // Do not leak the absolute path in a public endpoint.
      throw new Error('file storage not writable');
    }
  };
}
