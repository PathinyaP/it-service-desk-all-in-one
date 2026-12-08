import { z } from 'zod';
import {
  SYSTEM_ACCOUNT_STATUS,
  SYSTEM_ACCOUNT_TYPES,
  SYSTEM_AUTHENTICATION,
  SYSTEM_CATEGORIES,
  SYSTEM_CRITICALITY,
  SYSTEM_HOSTING,
  SYSTEM_ROLE_RISK,
  SYSTEM_STATUS,
} from './constants.ts';
import { isoDateSchema } from './sla.ts';

/**
 * IT audit & access governance (docs/11-it-audit.md §2): system register, system roles, accounts
 * and access grants. Every change is kept in the audit log under the system it belongs to.
 */

const id = z.string().min(1).max(64);
/** Optional text: empty or blank → null. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value));
const optId = id
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const optDate = isoDateSchema
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const optEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .enum(values)
    .or(z.literal(''))
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value));
const months = z.number().int().min(1).max(60);
const personSchema = z.object({ id: z.string(), displayName: z.string() });

export const systemCategorySchema = z.enum(SYSTEM_CATEGORIES);
export type SystemCategory = z.infer<typeof systemCategorySchema>;
export const systemCriticalitySchema = z.enum(SYSTEM_CRITICALITY);
export type SystemCriticality = z.infer<typeof systemCriticalitySchema>;
export const systemStatusSchema = z.enum(SYSTEM_STATUS);
export type SystemStatus = z.infer<typeof systemStatusSchema>;
export const systemHostingSchema = z.enum(SYSTEM_HOSTING);
export const systemAuthenticationSchema = z.enum(SYSTEM_AUTHENTICATION);
export const systemRoleRiskSchema = z.enum(SYSTEM_ROLE_RISK);
export type SystemRoleRisk = z.infer<typeof systemRoleRiskSchema>;
export const systemAccountTypeSchema = z.enum(SYSTEM_ACCOUNT_TYPES);
export type SystemAccountType = z.infer<typeof systemAccountTypeSchema>;
export const systemAccountStatusSchema = z.enum(SYSTEM_ACCOUNT_STATUS);
export type SystemAccountStatus = z.infer<typeof systemAccountStatusSchema>;

// --- systems ---

export const systemInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Short unique code (e.g. `SAP`, `M365`), used by imports and reports. */
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,49}$/),
  category: systemCategorySchema,
  businessOwnerId: optId,
  technicalTeamId: optId,
  criticality: systemCriticalitySchema.default('MEDIUM'),
  dataClassification: optText(100),
  hosting: optEnum(SYSTEM_HOSTING),
  authentication: optEnum(SYSTEM_AUTHENTICATION),
  reviewFrequencyMonths: months.default(12),
  privilegedReviewFrequencyMonths: months.default(6),
  status: systemStatusSchema.default('ACTIVE'),
  notes: optText(10_000),
});
export type SystemInput = z.input<typeof systemInputSchema>;

export const systemSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string(),
  category: systemCategorySchema,
  criticality: systemCriticalitySchema,
  status: systemStatusSchema,
  businessOwner: personSchema.nullable(),
  technicalTeam: z.object({ id: z.string(), name: z.string() }).nullable(),
  roleCount: z.number().int(),
  accountCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type SystemSummary = z.infer<typeof systemSummarySchema>;

export const systemRoleSchema = z.object({
  id: z.string(),
  systemId: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isPrivileged: z.boolean(),
  riskLevel: systemRoleRiskSchema,
  activeGrantCount: z.number().int(),
});
export type SystemRole = z.infer<typeof systemRoleSchema>;

/** One audit log row about the system, its roles, accounts or grants. */
export const accessHistoryEntrySchema = z.object({
  id: z.string(),
  at: z.iso.datetime(),
  action: z.string(),
  actor: personSchema.nullable(),
  details: z.unknown(),
});
export type AccessHistoryEntry = z.infer<typeof accessHistoryEntrySchema>;

export const systemDetailSchema = systemSummarySchema.extend({
  dataClassification: z.string().nullable(),
  hosting: systemHostingSchema.nullable(),
  authentication: systemAuthenticationSchema.nullable(),
  reviewFrequencyMonths: z.number().int(),
  privilegedReviewFrequencyMonths: z.number().int(),
  notes: z.string().nullable(),
  createdAt: z.iso.datetime(),
  roles: z.array(systemRoleSchema),
  /** Newest first, last 100. */
  history: z.array(accessHistoryEntrySchema),
});
export type SystemDetail = z.infer<typeof systemDetailSchema>;

export const systemListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  category: systemCategorySchema.optional(),
  criticality: systemCriticalitySchema.optional(),
  status: systemStatusSchema.optional(),
});
export type SystemListQuery = z.input<typeof systemListQuerySchema>;

export const systemRoleInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: optText(2000),
  isPrivileged: z.boolean().default(false),
  riskLevel: systemRoleRiskSchema.default('LOW'),
});
export type SystemRoleInput = z.input<typeof systemRoleInputSchema>;

// --- accounts ---

export const systemAccountInputSchema = z
  .object({
    systemId: id,
    accountName: z.string().trim().min(1).max(200),
    type: systemAccountTypeSchema.default('PERSONAL'),
    /** The person using a personal account. */
    userId: optId,
    /** Who answers for a shared, service, vendor or test account. */
    ownerUserId: optId,
    status: systemAccountStatusSchema.default('ACTIVE'),
    lastLoginAt: z.iso.datetime().nullable().default(null),
    expiresAt: optDate,
  })
  .refine((a) => a.type !== 'PERSONAL' || a.userId !== null, {
    error: 'A personal account needs its user',
    path: ['userId'],
  })
  .refine((a) => a.type === 'PERSONAL' || a.ownerUserId !== null, {
    error: 'A non-personal account needs an owner',
    path: ['ownerUserId'],
  });
export type SystemAccountInput = z.input<typeof systemAccountInputSchema>;

export const systemAccountSummarySchema = z.object({
  id: z.string(),
  systemId: z.string(),
  systemName: z.string(),
  accountName: z.string(),
  type: systemAccountTypeSchema,
  user: personSchema.nullable(),
  owner: personSchema.nullable(),
  status: systemAccountStatusSchema,
  lastLoginAt: z.iso.datetime().nullable(),
  expiresAt: isoDateSchema.nullable(),
  activeGrantCount: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type SystemAccountSummary = z.infer<typeof systemAccountSummarySchema>;

const ticketRefSchema = z.object({ id: z.string(), number: z.string() });

export const accessGrantSchema = z.object({
  id: z.string(),
  accountId: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  isPrivileged: z.boolean(),
  grantedAt: z.iso.datetime(),
  grantedBy: personSchema.nullable(),
  /** Approval evidence. */
  requestTicket: ticketRefSchema.nullable(),
  validUntil: isoDateSchema.nullable(),
  revokedAt: z.iso.datetime().nullable(),
  revokedBy: personSchema.nullable(),
  revokeTicket: ticketRefSchema.nullable(),
  reason: z.string().nullable(),
});
export type AccessGrant = z.infer<typeof accessGrantSchema>;

/** A grant given or revoked under a ticket, with its account and system (ticket side panel). */
export const ticketAccessGrantSchema = accessGrantSchema.extend({
  systemId: z.string(),
  systemName: z.string(),
  accountName: z.string(),
  user: personSchema.nullable(),
});
export type TicketAccessGrant = z.infer<typeof ticketAccessGrantSchema>;

/** How the leaver check acts on resolving or closing an offboarding ticket (FR-AUD-4). */
export const LEAVER_CHECK_MODES = ['BLOCK', 'WARN'] as const;
export type LeaverCheckMode = (typeof LEAVER_CHECK_MODES)[number];

/**
 * Offboarding ticket: what the person leaving still has. `leaver` is null when the ticket has
 * no person-leaving answer (not an offboarding ticket).
 */
export const leaverCheckSchema = z.object({
  leaver: personSchema.nullable(),
  mode: z.enum(LEAVER_CHECK_MODES),
  grants: z.array(ticketAccessGrantSchema),
  assets: z.array(z.object({ id: z.string(), assetTag: z.string(), name: z.string() })),
});
export type LeaverCheck = z.infer<typeof leaverCheckSchema>;

export const systemAccountDetailSchema = systemAccountSummarySchema.extend({
  createdAt: z.iso.datetime(),
  /** Active first, then revoked; newest first within each. */
  grants: z.array(accessGrantSchema),
});
export type SystemAccountDetail = z.infer<typeof systemAccountDetailSchema>;

export const systemAccountListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  systemId: id.optional(),
  userId: id.optional(),
  type: systemAccountTypeSchema.optional(),
  status: systemAccountStatusSchema.optional(),
});
export type SystemAccountListQuery = z.input<typeof systemAccountListQuerySchema>;

// --- grants ---

export const accessGrantInputSchema = z.object({
  accountId: id,
  roleId: id,
  /** When the access was given; default now. Earlier times record existing access. */
  grantedAt: z.iso.datetime().optional(),
  requestTicketId: optId,
  /** Last day of temporary access. */
  validUntil: optDate,
  reason: optText(2000),
});
export type AccessGrantInput = z.input<typeof accessGrantInputSchema>;

export const accessRevokeInputSchema = z.object({
  /** When the access was removed; default now. */
  revokedAt: z.iso.datetime().optional(),
  revokeTicketId: optId,
  /** Kept in the history (audit log). */
  reason: optText(2000),
});
export type AccessRevokeInput = z.input<typeof accessRevokeInputSchema>;
