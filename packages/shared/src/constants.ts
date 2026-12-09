/**
 * Value lists stored as strings in the database (docs/03-data-model.md §3).
 * Never a Prisma `enum` (SQL Server has none); validate with `z.enum(LIST)`.
 */

/** Ticket types — V3 adds PROBLEM and CHANGE to the UI; the values exist from V1. */
export const TICKET_TYPES = ['INCIDENT', 'SERVICE_REQUEST', 'PROBLEM', 'CHANGE'] as const;
/** Fixed status categories; admins create named statuses mapped to one of these. */
export const STATUS_CATEGORIES = [
  'NEW',
  'OPEN',
  'PENDING',
  'RESOLVED',
  'CLOSED',
  'CANCELLED',
] as const;
export const IMPACT = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const URGENCY = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const PRIORITY = ['P4', 'P3', 'P2', 'P1'] as const;
export const SOURCES = [
  'PORTAL',
  'EMAIL',
  'AGENT',
  'TEAMS',
  'LINE',
  'WHATSAPP',
  'API',
  'DEVICE',
] as const;
export const COMMENT_VISIBILITY = ['PUBLIC', 'INTERNAL'] as const;
export const TICKET_LINK_KINDS = ['RELATED', 'DUPLICATE', 'CAUSED_BY'] as const;
export const ASSET_STATUS = ['IN_STOCK', 'IN_USE', 'REPAIR', 'RETIRED', 'LOST'] as const;
export const KB_STATUS = ['DRAFT', 'REVIEW', 'PUBLISHED', 'ARCHIVED'] as const;
export const KB_AUDIENCE = ['PUBLIC', 'INTERNAL'] as const;
export const APPROVAL_STATUS = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export const SLA_METRIC = ['FIRST_RESPONSE', 'NEXT_RESPONSE', 'RESOLUTION'] as const;
export type SlaMetric = (typeof SLA_METRIC)[number];
export const JOB_STATUS = ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'DEAD'] as const;

// IT audit / access governance (docs/11-it-audit.md §2)
export const SYSTEM_CRITICALITY = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const SYSTEM_CATEGORIES = [
  'ERP',
  'EMAIL',
  'FILE_SHARE',
  'VPN',
  'SAAS',
  'NETWORK_DEVICE',
  'DATABASE',
  'IN_HOUSE',
  'OTHER',
] as const;
export const SYSTEM_HOSTING = ['ON_PREM', 'SAAS', 'CLOUD'] as const;
export const SYSTEM_AUTHENTICATION = ['LOCAL', 'AD', 'ENTRA_SSO', 'OTHER'] as const;
export const SYSTEM_STATUS = ['ACTIVE', 'RETIRED'] as const;
export const SYSTEM_ROLE_RISK = ['LOW', 'MEDIUM', 'HIGH'] as const;
export const SYSTEM_ACCOUNT_TYPES = ['PERSONAL', 'SHARED', 'SERVICE', 'VENDOR', 'TEST'] as const;
export const SYSTEM_ACCOUNT_STATUS = ['ACTIVE', 'DISABLED', 'REMOVED'] as const;
export const ACCESS_REVIEW_DECISIONS = ['KEEP', 'REMOVE', 'MODIFY', 'NOT_SURE'] as const;
export const ACCESS_REVIEW_STATUS = ['DRAFT', 'OPEN', 'CLOSED', 'CANCELLED'] as const;
export const ACCESS_REVIEWER_RULES = ['SYSTEM_OWNER', 'USER_MANAGER', 'NAMED'] as const;

export type TicketType = (typeof TICKET_TYPES)[number];
export type StatusCategory = (typeof STATUS_CATEGORIES)[number];
export type Impact = (typeof IMPACT)[number];
export type Urgency = (typeof URGENCY)[number];
export type Priority = (typeof PRIORITY)[number];

// IT budget & expense control (docs/12-it-budget.md §2)
export const COST_SPEND_TYPES = ['CAPEX', 'OPEX'] as const;
export const BUDGET_PLAN_STATUS = ['DRAFT', 'SUBMITTED', 'APPROVED', 'LOCKED'] as const;
export const BUDGET_TRANSFER_STATUS = ['PENDING', 'APPROVED', 'REJECTED'] as const;
export const EXPENSE_STATUS = ['DRAFT', 'RECORDED', 'VOID'] as const;
export const COMMITMENT_STATUS = ['OPEN', 'RELEASED', 'CANCELLED'] as const;
export const RECURRING_FREQUENCY = ['MONTHLY', 'QUARTERLY', 'HALF_YEARLY', 'YEARLY'] as const;
/** NOTICE_GIVEN: cancelled with the vendor; it ends at its renewal date. */
export const RECURRING_COST_STATUS = ['ACTIVE', 'NOTICE_GIVEN', 'ENDED'] as const;
/** Catalogue item budget check: none, show the budget to approvers, or add a budget step. */
export const BUDGET_CHECK_MODES = ['OFF', 'WARN', 'ENFORCE'] as const;
export const APPROVAL_STEP_CONDITIONS = ['OVER_BUDGET', 'COST_OVER'] as const;
