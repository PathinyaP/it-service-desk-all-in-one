import { describe, expect, it } from 'vitest';
import { PERMISSION_KEYS } from './permissions.ts';
import { SETTING_KEY_PATTERN, SETTINGS, settingWritePermission } from './settings.ts';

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

describe('settingWritePermission', () => {
  it('general and branding need settings.write; security and uploads the stronger permission', () => {
    expect(settingWritePermission('general.orgName')).toBe('settings.write');
    expect(settingWritePermission('branding.primaryColor')).toBe('settings.write');
    expect(settingWritePermission('security.lockout.minutes')).toBe('settings.security.write');
    expect(settingWritePermission('uploads.maxSizeMb')).toBe('settings.security.write');
    expect(settingWritePermission('sla.recalcOnPriorityChange')).toBe('settings.sla.write');
  });

  it('an unknown area defaults to the stronger permission', () => {
    expect(settingWritePermission('mail.smtp.password')).toBe('settings.security.write');
    expect(settingWritePermission('nodot')).toBe('settings.security.write');
  });

  it('every registered key maps to a real permission', () => {
    for (const key of Object.keys(SETTINGS)) {
      expect(PERMISSION_KEYS).toContain(settingWritePermission(key));
    }
  });
});
