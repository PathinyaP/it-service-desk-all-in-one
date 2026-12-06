import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

/** 256-bit random token for cookies and links (docs/06-security.md). */
export function newToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Only the hash is stored: a leaked DB does not give working sessions or reset links. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

/** Recovery codes: 10 groups like `k7p2-9xqm-4tfa` (no 0/o/1/l to avoid misreading). */
const CODE_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export function newRecoveryCode(): string {
  const chars = Array.from({ length: 12 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
  return `${chars.slice(0, 4).join('')}-${chars.slice(4, 8).join('')}-${chars.slice(8).join('')}`;
}

/** Users may type codes with spaces, upper case or without dashes. */
export function normaliseRecoveryCode(code: string): string {
  const compact = code.toLowerCase().replace(/[^a-z0-9]/g, '');
  return compact.length === 12
    ? `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8)}`
    : compact;
}

/**
 * CSRF token bound to the session (signed double submit): HMAC of the session token, so it needs
 * no storage and is useless with another session.
 */
export function csrfTokenFor(sessionToken: string, key: Buffer): string {
  return createHmac('sha256', key).update(sessionToken, 'utf8').digest('base64url');
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}
