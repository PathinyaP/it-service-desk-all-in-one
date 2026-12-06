import { describe, expect, it } from 'vitest';
import { timeZoneOptions } from './setup.ts';

describe('timeZoneOptions()', () => {
  it('lists IANA zones sorted, with UTC and the current value', () => {
    const zones = timeZoneOptions('Asia/Bangkok');
    expect(zones).toContain('Asia/Bangkok');
    expect(zones).toContain('UTC');
    expect([...zones].sort((a, b) => a.localeCompare(b))).toEqual(zones);
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('keeps an unusual saved value so the picker can show it', () => {
    expect(timeZoneOptions('Etc/GMT-7')).toContain('Etc/GMT-7');
  });
});
