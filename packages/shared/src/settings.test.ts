import { describe, expect, it } from 'vitest';
import { SETTING_KEY_PATTERN, SETTINGS } from './settings.ts';

describe('settings registry', () => {
  const entries = Object.entries(SETTINGS);

  it.each(entries)('%s has a valid key and a default that passes its schema', (key, def) => {
    expect(key).toMatch(SETTING_KEY_PATTERN);
    expect(def.schema.safeParse(def.default).success).toBe(true);
  });

  it('keys fit the Setting.key column (≤ 450 chars)', () => {
    for (const [key] of entries) expect(key.length).toBeLessThanOrEqual(450);
  });
});
