import { describe, expect, it } from 'vitest';
import { createSecretBox, SecretDecryptError } from './secret-box.ts';

const SECRET = 'unit-test-secret-'.padEnd(48, 'x');

describe('secret box (AES-256-GCM)', () => {
  const box = createSecretBox(SECRET, 'settings');

  it('round-trips text, including Thai and Japanese', () => {
    const text = 'p@ss — รหัสผ่าน — パスワード';
    expect(box.decrypt(box.encrypt(text, 'smtp.password'), 'smtp.password')).toBe(text);
  });

  it('uses a fresh IV each time and never contains the plaintext', () => {
    const a = box.encrypt('hunter2', 'k');
    const b = box.encrypt('hunter2', 'k');
    expect(a).not.toBe(b);
    expect(a).not.toContain('hunter2');
    expect(a.startsWith('v1.')).toBe(true);
  });

  it('rejects another context (value moved to another key)', () => {
    const envelope = box.encrypt('hunter2', 'a.key');
    expect(() => box.decrypt(envelope, 'b.key')).toThrow(SecretDecryptError);
  });

  it('rejects a tampered envelope', () => {
    const envelope = box.encrypt('hunter2', 'k');
    const last = envelope.at(-1) === 'A' ? 'B' : 'A';
    expect(() => box.decrypt(envelope.slice(0, -1) + last, 'k')).toThrow(SecretDecryptError);
    expect(() => box.decrypt('v1.AAAA', 'k')).toThrow(SecretDecryptError);
    expect(() => box.decrypt('v9.' + envelope.slice(3), 'k')).toThrow(SecretDecryptError);
  });

  it('cannot decrypt with another APP_SECRET or purpose', () => {
    const envelope = box.encrypt('hunter2', 'k');
    const otherSecret = createSecretBox('another-secret-'.padEnd(48, 'y'), 'settings');
    const otherPurpose = createSecretBox(SECRET, 'webhooks');
    expect(() => otherSecret.decrypt(envelope, 'k')).toThrow(SecretDecryptError);
    expect(() => otherPurpose.decrypt(envelope, 'k')).toThrow(SecretDecryptError);
  });
});
