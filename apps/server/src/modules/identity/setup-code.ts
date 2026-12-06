import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** File name of the code inside FILE_STORAGE_PATH (the data volume). */
export const SETUP_CODE_FILE = 'setup-code.txt';

export function setupCodePath(fileStoragePath: string): string {
  return join(fileStoragePath, SETUP_CODE_FILE);
}

/** Owner-only file (mode 600 on Linux/macOS; Windows uses the folder's permissions). */
export function writeSetupCodeFile(path: string, code: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${code}\n`, { encoding: 'utf8', mode: 0o600 });
}

export function removeSetupCodeFile(path: string): void {
  rmSync(path, { force: true });
}

/** Letters and digits that are hard to confuse when read or typed (no 0/O, 1/I/L, U). */
const ALPHABET = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
const GROUPS = 5;
const GROUP_LENGTH = 5;

/** `ABCDE-FGHJK-…`: 25 characters, about 122 bits. */
export function newSetupCode(): string {
  const chars: string[] = [];
  // Rejection sampling keeps every character equally likely (256 is not a multiple of 30).
  const limit = 256 - (256 % ALPHABET.length);
  while (chars.length < GROUPS * GROUP_LENGTH) {
    for (const byte of randomBytes(32)) {
      if (byte < limit && chars.length < GROUPS * GROUP_LENGTH) {
        chars.push(ALPHABET.charAt(byte % ALPHABET.length));
      }
    }
  }
  const groups: string[] = [];
  for (let i = 0; i < chars.length; i += GROUP_LENGTH) {
    groups.push(chars.slice(i, i + GROUP_LENGTH).join(''));
  }
  return groups.join('-');
}

/** Case, spaces and dashes do not matter when the code is typed back. */
export function normaliseSetupCode(code: string): string {
  return code.toUpperCase().replace(/[\s-]+/g, '');
}

const digest = (code: string): Buffer =>
  createHash('sha256').update(normaliseSetupCode(code)).digest();

/**
 * One-time code that protects the first-run setup (creating the first administrator). While no
 * user exists it is written to `setup-code.txt` in the data folder at start-up (never to the log:
 * docs/06-security.md) and changes on every restart. Whoever reaches a fresh install first cannot
 * take it over without access to the server's files.
 */
export class SetupCode {
  private hash: Buffer | null;
  private readonly onClose: () => void;

  constructor(code: string | null, onClose: () => void = () => undefined) {
    this.hash = code === null ? null : digest(code);
    this.onClose = onClose;
  }

  /** Constant-time compare; false once closed. */
  matches(candidate: string): boolean {
    if (!this.hash) return false;
    return timingSafeEqual(this.hash, digest(candidate));
  }

  /** After the first administrator exists. */
  close(): void {
    this.hash = null;
    this.onClose();
  }
}
