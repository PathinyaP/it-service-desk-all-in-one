import { generateSecret, generateURI, verifySync } from 'otplib';

/** TOTP per RFC 6238: SHA-1, 6 digits, 30 s — what every authenticator app supports. */
export function newTotpSecret(): string {
  return generateSecret();
}

export function totpUri(secret: string, issuer: string, account: string): string {
  return generateURI({ issuer, label: account, secret });
}

/**
 * Accepts the current code and one step either side (clock drift). Returns the accepted time step,
 * or null. Codes at or before `lastUsedStep` are refused so a seen code cannot be replayed.
 */
export function verifyTotp(
  secret: string,
  code: string,
  lastUsedStep: number | null,
  epochSeconds?: number,
): number | null {
  const token = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(token)) return null;
  const result = verifySync({
    secret,
    token,
    epochTolerance: 30,
    ...(epochSeconds === undefined ? {} : { epoch: epochSeconds }),
    ...(lastUsedStep === null ? {} : { afterTimeStep: lastUsedStep }),
  });
  // The TOTP variant of the result carries the matched time step.
  return result.valid && 'timeStep' in result ? result.timeStep : null;
}
