import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { AppError } from '../errors.ts';

/**
 * AES-256-GCM for secrets at rest (docs/06-security.md: key via HKDF from APP_SECRET).
 *
 * Envelope: `v1.<base64url(iv | tag | ciphertext)>`. The version prefix lets a later key or
 * algorithm change re-encrypt old values. Callers pass `context` (e.g. the setting key) as
 * additional authenticated data, so a ciphertext copied to another row fails to decrypt.
 */
const VERSION = 'v1';
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class SecretDecryptError extends AppError {
  override readonly name = 'SecretDecryptError';
  constructor() {
    // No detail on purpose: the cause is a changed APP_SECRET or tampered data.
    super(500, 'secret_decrypt_failed', 'A stored secret could not be decrypted');
  }
}

export interface SecretBox {
  encrypt(plaintext: string, context: string): string;
  decrypt(envelope: string, context: string): string;
}

/** A 256-bit key for one purpose, derived from APP_SECRET (HKDF-SHA256). */
export function deriveKey(appSecret: string, purpose: string): Buffer {
  return Buffer.from(hkdfSync('sha256', appSecret, 'itdesk', `itdesk/${purpose}/v1`, 32));
}

/** `purpose` separates keys for different uses derived from the one APP_SECRET. */
export function createSecretBox(appSecret: string, purpose: string): SecretBox {
  const key = deriveKey(appSecret, purpose);

  return {
    encrypt(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(context, 'utf8'));
      const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      const packed = Buffer.concat([iv, cipher.getAuthTag(), body]);
      return `${VERSION}.${packed.toString('base64url')}`;
    },

    decrypt(envelope, context) {
      const [version, data] = envelope.split('.', 2);
      if (version !== VERSION || data === undefined) throw new SecretDecryptError();
      const packed = Buffer.from(data, 'base64url');
      if (packed.length < IV_BYTES + TAG_BYTES) throw new SecretDecryptError();
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, packed.subarray(0, IV_BYTES));
        decipher.setAAD(Buffer.from(context, 'utf8'));
        decipher.setAuthTag(packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
        const body = packed.subarray(IV_BYTES + TAG_BYTES);
        return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
      } catch {
        throw new SecretDecryptError();
      }
    },
  };
}
