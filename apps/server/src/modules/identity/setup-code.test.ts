import { describe, expect, it } from 'vitest';
import { newSetupCode, normaliseSetupCode, SetupCode } from './setup-code.ts';

describe('setup code', () => {
  it('is five groups of five easy-to-read characters, different every time', () => {
    const code = newSetupCode();
    expect(code).toMatch(/^[A-HJKMNP-TV-Z2-9]{5}(-[A-HJKMNP-TV-Z2-9]{5}){4}$/);
    expect(newSetupCode()).not.toBe(code);
  });

  it('ignores case, spaces and dashes', () => {
    expect(normaliseSetupCode(' abcde-fghjk mnpqr ')).toBe('ABCDEFGHJKMNPQR');
  });

  it('matches only the right code, and nothing after close()', () => {
    let closed = false;
    const setup = new SetupCode('ABCDE-FGHJK', () => {
      closed = true;
    });
    expect(setup.matches('abcde fghjk')).toBe(true);
    expect(setup.matches('ABCDE-FGHJX')).toBe(false);
    expect(setup.matches('')).toBe(false);
    setup.close();
    expect(closed).toBe(true);
    expect(setup.matches('ABCDE-FGHJK')).toBe(false);
    expect(new SetupCode(null).matches('ABCDE-FGHJK')).toBe(false);
  });
});
