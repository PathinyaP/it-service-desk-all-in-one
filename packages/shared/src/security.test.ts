import { describe, expect, it } from 'vitest';
import { DEFAULT_ROLES } from './permissions.ts';
import {
  ipRangeSchema,
  isAdminOnly,
  isStaff,
  matchingProfile,
  PROFILE_SETTING_KEYS,
  SECURITY_PROFILE_VALUES,
  SECURITY_PROFILES,
} from './security.ts';
import { SETTINGS } from './settings.ts';

describe('security profiles', () => {
  it('Standard is exactly the registry defaults', () => {
    for (const key of PROFILE_SETTING_KEYS) {
      expect(SETTINGS[key].default).toBe(SECURITY_PROFILE_VALUES.STANDARD[key]);
    }
  });

  it.each(SECURITY_PROFILES)('%s sets the same keys with valid values, and is recognised', (p) => {
    const values = SECURITY_PROFILE_VALUES[p];
    expect(Object.keys(values)).toEqual(PROFILE_SETTING_KEYS);
    for (const key of PROFILE_SETTING_KEYS) {
      expect(SETTINGS[key].schema.safeParse(values[key]).success).toBe(true);
    }
    expect(matchingProfile((key) => values[key])).toBe(p);
  });

  it('one changed value makes it a custom profile', () => {
    const strict = SECURITY_PROFILE_VALUES.STRICT;
    expect(
      matchingProfile((key) => (key === 'security.lockout.minutes' ? 20 : strict[key])),
    ).toBeNull();
  });
});

describe('staff and admin rules', () => {
  it('portal roles are not staff, every other default role is', () => {
    const staff = Object.entries(DEFAULT_ROLES)
      .filter(([, role]) => isStaff(role.permissions))
      .map(([key]) => key);
    expect(staff).toEqual([
      'agent',
      'team_lead',
      'admin',
      'auditor',
      'budget_admin',
      'finance_viewer',
    ]);
    expect(isStaff([])).toBe(false);
  });

  it('a route is admin-only when every permission that opens it is', () => {
    expect(isAdminOnly(['user.manage'])).toBe(true);
    expect(isAdminOnly(['settings.read', 'settings.sla.write'])).toBe(true);
    expect(isAdminOnly(['user.read', 'user.manage'])).toBe(false);
    expect(isAdminOnly([])).toBe(false);
  });

  it('accepts addresses and CIDR ranges only', () => {
    for (const ok of ['10.0.0.1', '10.0.0.0/8', '::1', 'fd00::/8']) {
      expect(ipRangeSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of ['', '10.0.0', '10.0.0.0/33', 'localhost', '*']) {
      expect(ipRangeSchema.safeParse(bad).success).toBe(false);
    }
  });
});
