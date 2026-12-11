import { z } from 'zod';
import { UNKNOWN_SENDER_RULES } from './mail.ts';
import type { Permission } from './permissions.ts';
import { ipRangeSchema, MFA_SCOPES } from './security.ts';

/**
 * Settings registry: every business setting the app knows, with its Zod schema and default.
 * Values live in the DB `Setting` table (JSON text); a key without a row uses its default.
 * Bootstrap config (DB URL, APP_SECRET, port) stays in `.env` — never here (docs/02 §8).
 *
 * `secret: true` → stored encrypted (AES-256-GCM) and never returned by APIs (masked).
 * Add a key here, then read it with `settings.get(key)` on the server. The admin UI (M3+) renders
 * forms from the same definitions.
 */
export interface SettingDefinition<S extends z.ZodType = z.ZodType> {
  readonly schema: S;
  readonly default: z.infer<S>;
  readonly secret: boolean;
}

/** Keys are `area.name` (lowercase, dots, camelCase segments). */
export const SETTING_KEY_PATTERN = /^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/;

export type SettingsRegistry = Readonly<Record<string, SettingDefinition>>;

export function defineSetting<S extends z.ZodType>(
  schema: S,
  defaultValue: z.infer<S>,
  options: { secret?: boolean } = {},
): SettingDefinition<S> {
  return { schema, default: defaultValue, secret: options.secret ?? false };
}

const shortText = (max = 200) => z.string().trim().max(max);
const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a #RRGGBB colour');
/** A tax rate in percent, at most 2 decimals. */
const rate = z
  .number()
  .min(0)
  .max(100)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-9, 'At most 2 decimals');
const ticketPrefix = z.string().regex(/^[A-Z][A-Z0-9]{0,9}$/, 'Use 1-10 capital letters or digits');

/**
 * V1 settings. Security defaults are the "Standard" profile in docs/06-security.md §1; the
 * profile switch (`security.ts`) only changes these values.
 */
export const SETTINGS = {
  'general.orgName': defineSetting(shortText().min(1), 'IT Desk'),
  'general.defaultLocale': defineSetting(z.string().min(2).max(35), 'en'),
  'general.timeZone': defineSetting(z.string().min(1).max(64), 'Asia/Bangkok'),

  'branding.primaryColor': defineSetting(hexColor, '#2563eb'),
  'branding.accentColor': defineSetting(hexColor, '#f59e0b'),

  'security.password.minLength': defineSetting(z.number().int().min(8).max(128), 12),
  'security.lockout.maxFailures': defineSetting(z.number().int().min(3).max(100), 10),
  'security.lockout.minutes': defineSetting(z.number().int().min(1).max(1440), 15),
  'security.session.agentIdleMinutes': defineSetting(z.number().int().min(5).max(43_200), 480),
  'security.session.portalIdleMinutes': defineSetting(z.number().int().min(5).max(129_600), 43_200),
  /** Role keys whose members must enrol TOTP. */
  'security.mfa.requiredRoles': defineSetting(z.array(z.string().min(1).max(64)).max(50), [
    'admin',
  ]),
  /** Two-step sign-in for more people than the roles above. */
  'security.mfa.scope': defineSetting(z.enum(MFA_SCOPES), 'ROLES'),
  /** Admin changes need the password again after this many minutes; 0 = off. */
  'security.session.adminReauthMinutes': defineSetting(z.number().int().min(0).max(1440), 0),
  /** Addresses/CIDR ranges that may use the admin console and admin APIs; empty = any. */
  'security.admin.allowedIps': defineSetting(z.array(ipRangeSchema).max(200), []),
  /** Tickets in a category with "Identity check required" need a verified identity to resolve. */
  'security.identityCheck.enabled': defineSetting(z.boolean(), false),
  /** How agents may verify who is asking (FR-TKT-12). */
  'security.identityCheck.methods': defineSetting(z.array(shortText(100).min(1)).min(1).max(20), [
    'Callback',
    'Teams/video',
    'In person',
    'Manager approval',
  ]),

  /** Ticket number = `<prefix>-<year>-<5 digits>`, counted per type and year (FR-TKT-2). */
  'tickets.numberPrefixes': defineSetting(
    z.object({
      INCIDENT: ticketPrefix,
      SERVICE_REQUEST: ticketPrefix,
      PROBLEM: ticketPrefix,
      CHANGE: ticketPrefix,
    }),
    { INCIDENT: 'INC', SERVICE_REQUEST: 'REQ', PROBLEM: 'PRB', CHANGE: 'CHG' },
  ),
  /** A requester's reply on a PENDING ticket moves it back to OPEN (docs/04-workflows.md §1). */
  'tickets.reopenOnRequesterReply': defineSetting(z.boolean(), true),
  /** Days a requester may reopen a resolved ticket (FR-TKT-6; also the auto-close delay). */
  'tickets.reopenDays': defineSetting(z.number().int().min(0).max(90), 7),
  /** A priority change moves running SLA clocks to the new priority's target (docs/04 §4). */
  'sla.recalcOnPriorityChange': defineSetting(z.boolean(), true),
  /** Resolving needs a resolution code and note (docs/04-workflows.md §1). */
  'tickets.resolution.required': defineSetting(z.boolean(), true),
  'tickets.resolution.codes': defineSetting(
    z
      .array(
        z
          .string()
          .regex(/^[A-Z][A-Z0-9_]{0,49}$/)
          .max(50),
      )
      .min(1)
      .max(50),
    ['FIXED', 'WORKAROUND', 'NO_FAULT_FOUND', 'USER_EDUCATION', 'DUPLICATE', 'OTHER'],
  ),

  /** ADR-010: user who gets the "requester's manager" step when the requester has no manager. */
  'approvals.fallbackApproverId': defineSetting(z.string().max(64), ''),
  /** Days an emailed approve/reject link stays valid (FR-APR-2). */
  'approvals.linkExpiryDays': defineSetting(z.number().int().min(1).max(30), 7),
  /**
   * Offboarding tickets while the leaver still has access or assets (FR-AUD-4): BLOCK refuses
   * to resolve or close them, WARN only shows the list.
   */
  'access.leaverCheck': defineSetting(z.enum(['BLOCK', 'WARN']), 'BLOCK'),

  /** First month of the fiscal year (4 = April–March); the FY is named by its end year. */
  'budget.fiscalYearStartMonth': defineSetting(z.number().int().min(1).max(12), 4),
  /** Currency of all budgets and reports (ISO 4217). */
  'budget.baseCurrency': defineSetting(z.string().regex(/^[A-Z]{3}$/), 'THB'),
  /** VAT rates (%) offered on expenses; the first is the default. Entered amounts, not filing. */
  'budget.vatRates': defineSetting(z.array(rate).min(1).max(10), [7, 0]),
  /** Withholding tax rates (%) offered on expenses. */
  'budget.whtRates': defineSetting(z.array(rate).min(1).max(10), [0, 1, 2, 3, 5]),
  /**
   * Budget admin who gets the extra budget step of an over-budget request when its line has no
   * active owner (docs/12 §3.2). Empty: the approvals fallback approver.
   */
  'budget.fallbackApproverId': defineSetting(z.string().max(64), ''),
  /** Raise a ticket for the owner when a recurring cost's renewal notice is due (docs/12 §3.4). */
  'budget.renewalTickets': defineSetting(z.boolean(), false),
  /** Create a DRAFT expense for each charge of an active recurring cost, in its month. */
  'budget.recurringDrafts': defineSetting(z.boolean(), false),

  /** Mail from an address no user has: make a requester, hold for review or bounce (docs/04 §5). */
  'mail.unknownSender': defineSetting(z.enum(UNKNOWN_SENDER_RULES), 'HOLD'),
  /** Larger incoming mail is not turned into tickets (it stays in the mailbox, logged FAILED). */
  'mail.maxSizeMb': defineSetting(z.number().int().min(1).max(150), 25),

  /** clamd address `host:port`; when set, every upload is scanned before it is kept. */
  'uploads.clamavAddress': defineSetting(
    z.union([
      z.literal(''),
      z
        .string()
        .max(260)
        .regex(/^([A-Za-z0-9._-]+|\[[0-9a-fA-F:]+\]):\d{1,5}$/),
    ]),
    '',
  ),
  /** Refuse uploads when no virus scanner is set up. */
  'uploads.requireScan': defineSetting(z.boolean(), false),
  'uploads.maxSizeMb': defineSetting(z.number().int().min(1).max(500), 20),
  'uploads.allowedExtensions': defineSetting(
    z
      .array(
        z
          .string()
          .regex(/^[a-z0-9]{1,10}$/)
          .max(10),
      )
      .max(200),
    [
      'png',
      'jpg',
      'jpeg',
      'gif',
      'webp',
      'pdf',
      'txt',
      'csv',
      'log',
      'docx',
      'xlsx',
      'pptx',
      'zip',
      'eml',
      'msg',
    ],
  ),
} as const satisfies SettingsRegistry;

export type AppSettings = typeof SETTINGS;
export type SettingKey<R extends SettingsRegistry = AppSettings> = Extract<keyof R, string>;
export type SettingValue<
  K extends SettingKey<R>,
  R extends SettingsRegistry = AppSettings,
> = z.infer<R[K]['schema']>;

/** What APIs return for a setting: secrets never leave the server, only whether one is set. */
export const settingViewSchema = z.object({
  key: z.string(),
  secret: z.boolean(),
  isDefault: z.boolean(),
  /** `null` for secrets. */
  value: z.unknown(),
  /** Secrets only: a value is stored. */
  isSet: z.boolean().optional(),
  updatedAt: z.iso.datetime().nullable(),
  updatedBy: z.string().nullable(),
});
export type SettingView = z.infer<typeof settingViewSchema>;

/**
 * Permission needed to change a setting, by the key's area. Upload limits are security settings
 * (FR-ADM-10). New areas must be added here; unknown areas fall back to the strictest.
 */
const AREA_WRITE_PERMISSION: Readonly<Record<string, Permission>> = {
  general: 'settings.write',
  branding: 'settings.write',
  security: 'settings.security.write',
  uploads: 'settings.security.write',
  tickets: 'settings.servicedesk.write',
  sla: 'settings.sla.write',
  approvals: 'settings.servicedesk.write',
  access: 'settings.servicedesk.write',
  budget: 'budget.manage',
  mail: 'settings.channels.write',
};

export function settingWritePermission(key: string): Permission {
  return AREA_WRITE_PERMISSION[key.split('.')[0] ?? ''] ?? 'settings.security.write';
}

export const settingUpdateRequestSchema = z.object({ value: z.unknown() });

/**
 * Public, unauthenticated look of the app (login page, portal). Only branding — never anything
 * from `security.*` or secrets.
 */
export const publicBrandingSchema = z.object({
  orgName: z.string(),
  primaryColor: hexColor,
  accentColor: hexColor,
  defaultLocale: z.string(),
});
export type PublicBranding = z.infer<typeof publicBrandingSchema>;
