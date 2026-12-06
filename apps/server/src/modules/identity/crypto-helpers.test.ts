import { generateSync } from 'otplib';
import { describe, expect, it } from 'vitest';
import { checkPassword, hashPassword, passwordNeedsRehash, verifyPassword } from './password.ts';
import {
  csrfTokenFor,
  hashToken,
  newRecoveryCode,
  newToken,
  normaliseRecoveryCode,
  safeEqual,
} from './tokens.ts';
import { newTotpSecret, totpUri, verifyTotp } from './totp.ts';

describe('password hashing', () => {
  it('hashes with argon2id and verifies', async () => {
    const hash = await hashPassword('correct horse battery');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'correct horse battery')).toBe(true);
    expect(await verifyPassword(hash, 'wrong horse battery')).toBe(false);
    expect(await verifyPassword('not-a-hash', 'x')).toBe(false);
    expect(passwordNeedsRehash(hash)).toBe(false);
  });
});

describe('password policy', () => {
  it('checks length in characters (Thai counts per code point)', () => {
    expect(checkPassword('short', 12)).toContain('too_short');
    expect(checkPassword('ภาษาไทยยาวพอแล้วนะ', 12)).toEqual([]);
    expect(checkPassword('x'.repeat(257), 12)).toContain('too_long');
  });

  it('rejects common and identity-based passwords', () => {
    expect(checkPassword('Password1234', 12)).toContain('too_common');
    // From the bundled NCSC breached list (ADR-005), any case; short ones with a lower minimum.
    expect(checkPassword('Q1W2E3R4T5Y6', 12)).toEqual(['too_common']);
    expect(checkPassword('iloveyou', 8)).toEqual(['too_common']);
    expect(checkPassword('correct horse battery staple', 12)).toEqual([]);
    expect(checkPassword('somchai-is-great', 12, { email: 'somchai@example.com' })).toContain(
      'contains_identity',
    );
    expect(checkPassword('a long unrelated phrase', 12, { email: 'somchai@example.com' })).toEqual(
      [],
    );
  });
});

describe('tokens', () => {
  it('makes 256-bit tokens and stable hashes', () => {
    const token = newToken();
    expect(Buffer.from(token, 'base64url')).toHaveLength(32);
    expect(newToken()).not.toBe(token);
    expect(hashToken(token)).toBe(hashToken(token));
    expect(hashToken(token)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('recovery codes are readable and normalise user input', () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/);
    expect(normaliseRecoveryCode(` ${code.replaceAll('-', '').toUpperCase()} `)).toBe(code);
  });

  it('CSRF token depends on the session and the key', () => {
    const key = Buffer.alloc(32, 1);
    const a = csrfTokenFor('session-a', key);
    expect(safeEqual(a, csrfTokenFor('session-a', key))).toBe(true);
    expect(safeEqual(a, csrfTokenFor('session-b', key))).toBe(false);
    expect(safeEqual(a, csrfTokenFor('session-a', Buffer.alloc(32, 2)))).toBe(false);
    expect(safeEqual(a, 'short')).toBe(false);
  });
});

describe('TOTP', () => {
  const secret = newTotpSecret();
  const now = 1_800_000_000;

  it('accepts the current code and one step of drift, returns the step', () => {
    const code = generateSync({ secret, epoch: now });
    expect(verifyTotp(secret, code, null, now)).toBe(Math.floor(now / 30));
    expect(verifyTotp(secret, code, null, now + 30)).not.toBeNull();
    expect(verifyTotp(secret, code, null, now + 120)).toBeNull();
    expect(verifyTotp(secret, 'abcdef', null, now)).toBeNull();
  });

  it('refuses a replayed code', () => {
    const code = generateSync({ secret, epoch: now });
    const step = verifyTotp(secret, code, null, now);
    expect(verifyTotp(secret, code, step, now)).toBeNull();
  });

  it('builds an otpauth URI', () => {
    expect(totpUri(secret, 'IT Desk', 'a@b.co')).toMatch(
      /^otpauth:\/\/totp\/IT%20Desk:a%40b\.co\?/,
    );
  });
});
