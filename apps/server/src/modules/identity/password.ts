import argon2 from 'argon2';

/**
 * argon2id with the OWASP Password Storage Cheat Sheet baseline (m = 19 MiB, t = 2, p = 1):
 * memory-hard and fast enough for a small server. Stored hashes carry their own parameters, so
 * raising them later only needs `needsRehash()` at the next login.
 */
const HASH_OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, HASH_OPTIONS);
}

/** Constant-time compare inside argon2; a malformed hash counts as a mismatch. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export function passwordNeedsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, HASH_OPTIONS);
}

let dummyHash: Promise<string> | undefined;

/** Verify against a throwaway hash so an unknown email takes as long as a wrong password. */
export async function burnPasswordCheck(password: string): Promise<void> {
  dummyHash ??= hashPassword('itdesk-timing-equaliser');
  await verifyPassword(await dummyHash, password);
}

export const PASSWORD_MAX_LENGTH = 256;

export type PasswordIssue = 'too_short' | 'too_long' | 'too_common' | 'contains_identity';

/**
 * Very common passwords, rejected regardless of length policy. The "local top-100k breached list"
 * in docs/06-security.md is pending the owner's choice of source/licence (docs/open-questions.md
 * Q-001); this short own list covers the worst cases meanwhile.
 */
const COMMON_PASSWORDS = new Set([
  '123456789012',
  '1234567890123',
  'password1234',
  'password12345',
  'passwordpassword',
  'qwertyuiop12',
  'qwertyuiopasdf',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'aaaaaaaaaaaa',
  'abcdefghijkl',
  'abc123abc123',
  'iloveyou1234',
  'administrator',
  'administrator1',
  'changeme1234',
  'letmein12345',
  'welcome12345',
  'welcome@1234',
  'p@ssw0rd1234',
  'p@ssword1234',
  'password@123',
  'password@1234',
  'qwerty123456',
  'zaq12wsxcde3',
  '111111111111',
  '000000000000',
  '123123123123',
  '123qweasdzxc',
  'football1234',
  'baseball1234',
  'superman1234',
  'sunshine1234',
  'princess1234',
]);

export interface PasswordContext {
  email?: string | null;
  displayName?: string | null;
}

/** ASVS-style policy: length only (no composition rules), block common and identity-based ones. */
export function checkPassword(
  password: string,
  minLength: number,
  context: PasswordContext = {},
): PasswordIssue[] {
  const issues: PasswordIssue[] = [];
  // NIST SP 800-63B: each Unicode code point counts as one character (not UTF-16 units).
  const length = Array.from(password).length;
  if (length < minLength) issues.push('too_short');
  if (length > PASSWORD_MAX_LENGTH) issues.push('too_long');
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) issues.push('too_common');
  const identityParts = [context.email?.split('@')[0], context.displayName]
    .map((part) => part?.trim().toLowerCase() ?? '')
    .filter((part) => part.length >= 4);
  if (identityParts.some((part) => lower.includes(part))) issues.push('contains_identity');
  return issues;
}
