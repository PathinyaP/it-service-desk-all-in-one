import { z } from 'zod';
import { DEFAULT_ROLES, type Permission } from './permissions.ts';
import type { SettingKey, SettingValue } from './settings.ts';

// Security profiles and the rules they switch (docs/06-security.md §1).

/** One address or CIDR range, IPv4 or IPv6. */
export const ipRangeSchema = z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()]);

/**
 * Who must use two-step sign-in, on top of `security.mfa.requiredRoles`: nobody else, everyone
 * with more than portal permissions, or every user.
 */
export const MFA_SCOPES = ['ROLES', 'STAFF', 'ALL'] as const;

export const SECURITY_PROFILES = ['STANDARD', 'STRICT'] as const;
export type SecurityProfile = (typeof SECURITY_PROFILES)[number];

type ProfileValues = { readonly [K in SettingKey]?: SettingValue<K> };

/**
 * The values a profile sets. Site-specific settings (admin IP allow-list, scanner address) are not
 * here: switching the profile must not guess or wipe them.
 */
export const SECURITY_PROFILE_VALUES = {
  STANDARD: {
    'security.password.minLength': 12,
    'security.mfa.scope': 'ROLES',
    'security.lockout.maxFailures': 10,
    'security.lockout.minutes': 15,
    'security.session.agentIdleMinutes': 480,
    'security.session.portalIdleMinutes': 43_200,
    'security.session.adminReauthMinutes': 0,
    'uploads.requireScan': false,
    'security.identityCheck.enabled': false,
  },
  STRICT: {
    'security.password.minLength': 14,
    // Portal users stay optional on purpose (ADR-011).
    'security.mfa.scope': 'STAFF',
    'security.lockout.maxFailures': 5,
    'security.lockout.minutes': 30,
    'security.session.agentIdleMinutes': 30,
    'security.session.portalIdleMinutes': 480,
    'security.session.adminReauthMinutes': 15,
    'uploads.requireScan': true,
    'security.identityCheck.enabled': true,
  },
} as const satisfies Record<SecurityProfile, ProfileValues>;

export type ProfileSettingKey = keyof (typeof SECURITY_PROFILE_VALUES)['STANDARD'];
export const PROFILE_SETTING_KEYS = Object.keys(
  SECURITY_PROFILE_VALUES.STANDARD,
) as ProfileSettingKey[];

/** The profile whose values are all in use, or null when they were changed one by one. */
export function matchingProfile(
  value: (key: ProfileSettingKey) => unknown,
): SecurityProfile | null {
  return (
    SECURITY_PROFILES.find((profile) =>
      PROFILE_SETTING_KEYS.every((key) => SECURITY_PROFILE_VALUES[profile][key] === value(key)),
    ) ?? null
  );
}

export const securityProfileRequestSchema = z.object({ profile: z.enum(SECURITY_PROFILES) });

const PORTAL_PERMISSIONS: ReadonlySet<string> = new Set(DEFAULT_ROLES.approver.permissions);

/** IT staff for the security rules: anyone who may do more than an end user or approver. */
export function isStaff(permissions: Iterable<string>): boolean {
  return [...permissions].some((permission) => !PORTAL_PERMISSIONS.has(permission));
}

const ADMIN_ONLY: ReadonlySet<Permission> = new Set<Permission>([
  'user.manage',
  'role.manage',
  'org.manage',
  'settings.read',
  'settings.write',
  'settings.security.write',
  'settings.servicedesk.write',
  'settings.sla.write',
  'settings.channels.write',
  'settings.templates.write',
  'settings.automation.write',
  'settings.languages.write',
  'apitoken.manage',
  'data.export',
  'auditlog.read',
]);

/**
 * True when only administration permissions open a route, so it falls under the admin IP
 * allow-list and password re-check. Lists that agents also read stay out.
 */
export function isAdminOnly(permissions: readonly Permission[]): boolean {
  return permissions.length > 0 && permissions.every((permission) => ADMIN_ONLY.has(permission));
}
