import { z } from 'zod';
import { fromCents, MONEY_PATTERN, toCents } from './budget.ts';
import { APPROVAL_STATUS, APPROVAL_STEP_CONDITIONS } from './constants.ts';

/**
 * Approvals (FR-APR-1..3, docs/04-workflows.md §3): chains of steps on catalogue items, one
 * `Approval` row per approver and step, decisions from the portal or a signed email link.
 */

const id = z.string().min(1).max(64);
const optId = id
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value));
const personSchema = z.object({ id: z.string(), displayName: z.string() });

/** Who approves a step: one user, the requester's manager, or the members of a team. */
export const APPROVER_TYPES = ['USER', 'REQUESTER_MANAGER', 'TEAM'] as const;
export type ApproverType = (typeof APPROVER_TYPES)[number];
/** For a team step: one member's approval is enough (ANY), or every member's (ALL). */
export const APPROVAL_RULES = ['ANY', 'ALL'] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];
export const APPROVAL_CHANNELS = ['PORTAL', 'EMAIL_LINK'] as const;
export type ApprovalChannel = (typeof APPROVAL_CHANNELS)[number];
export const approvalStatusSchema = z.enum(APPROVAL_STATUS);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

// --- chains (admin) ---

/**
 * A step with a condition runs only when it holds: `OVER_BUDGET` (the budget check found the
 * request over budget or without a line), `COST_OVER` (estimated cost > `conditionAmount`).
 */
export const approvalStepConditionSchema = z.enum(APPROVAL_STEP_CONDITIONS);
export type ApprovalStepCondition = z.infer<typeof approvalStepConditionSchema>;

export const approvalStepInputSchema = z
  .object({
    approverType: z.enum(APPROVER_TYPES),
    /** User id for USER, team id for TEAM; empty for REQUESTER_MANAGER. */
    approverRef: optId,
    rule: z.enum(APPROVAL_RULES).default('ANY'),
    condition: approvalStepConditionSchema.nullable().default(null),
    conditionAmount: z
      .string()
      .trim()
      .regex(MONEY_PATTERN, 'Use an amount like 1234.50')
      .or(z.literal(''))
      .nullable()
      .default(null)
      .transform((value) => (value ? fromCents(toCents(value)) : null)),
  })
  .refine((s) => (s.approverType === 'REQUESTER_MANAGER') === (s.approverRef === null), {
    error: 'A user or team step needs its user or team; a manager step has none',
    path: ['approverRef'],
  })
  .refine((s) => (s.condition === 'COST_OVER') === (s.conditionAmount !== null), {
    error: 'An estimated cost condition needs its amount; other steps have none',
    path: ['conditionAmount'],
  });
export type ApprovalStepInput = z.input<typeof approvalStepInputSchema>;

export const approvalChainInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: optText(2000),
  isActive: z.boolean().default(true),
  /** In order; step 1 first. */
  steps: z.array(approvalStepInputSchema).min(1).max(10),
});
export type ApprovalChainInput = z.input<typeof approvalChainInputSchema>;

export const approvalStepSchema = z.object({
  approverType: z.enum(APPROVER_TYPES),
  approverRef: z.string().nullable(),
  /** Name of the user or team (empty when it was deleted). */
  approverName: z.string().nullable(),
  rule: z.enum(APPROVAL_RULES),
  condition: approvalStepConditionSchema.nullable(),
  conditionAmount: z.string().nullable(),
});
export type ApprovalStep = z.infer<typeof approvalStepSchema>;

export const approvalChainSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isActive: z.boolean(),
  steps: z.array(approvalStepSchema),
  /** Catalogue items that use the chain. */
  itemCount: z.number().int(),
});
export type ApprovalChain = z.infer<typeof approvalChainSchema>;

// --- approvals ---

export const approvalSchema = z.object({
  id: z.string(),
  ticket: z.object({ id: z.string(), number: z.string(), title: z.string() }),
  requester: personSchema,
  stepOrder: z.number().int(),
  approver: personSchema,
  status: approvalStatusSchema,
  comment: z.string().nullable(),
  decidedAt: z.iso.datetime().nullable(),
  decidedVia: z.enum(APPROVAL_CHANNELS).nullable(),
  createdAt: z.iso.datetime(),
});
export type Approval = z.infer<typeof approvalSchema>;

/**
 * Budget facts of a request with a budget check (docs/12 §3.2), in base currency. Amounts of the
 * line are null when no line was found.
 */
export const requestBudgetSchema = z.object({
  mode: z.enum(['WARN', 'ENFORCE']),
  estimatedCost: z.string(),
  lineId: z.string().nullable(),
  /** "CODE · cost centre · description". */
  lineName: z.string().nullable(),
  budget: z.string().nullable(),
  actual: z.string().nullable(),
  committed: z.string().nullable(),
  available: z.string().nullable(),
  /** As found when the request was made; decides the extra budget step. */
  overBudget: z.boolean(),
});
export type RequestBudget = z.infer<typeof requestBudgetSchema>;

/** What the approver sees to decide: the request as the requester filled it in. */
export const approvalDetailSchema = approvalSchema.extend({
  descriptionHtml: z.string(),
  catalogItemName: z.string().nullable(),
  /** Budget now (null without a budget check). */
  budget: requestBudgetSchema.nullable(),
  /** Budget when this approval was decided. */
  budgetSnapshot: requestBudgetSchema.nullable(),
});
export type ApprovalDetail = z.infer<typeof approvalDetailSchema>;

export const approvalListQuerySchema = z.object({ status: approvalStatusSchema.optional() });
export type ApprovalListQuery = z.input<typeof approvalListQuerySchema>;

export const approvalDecisionSchema = z
  .object({
    decision: z.enum(['APPROVED', 'REJECTED']),
    comment: optText(2000),
  })
  .refine((d) => d.decision === 'APPROVED' || d.comment !== null, {
    error: 'A rejection needs a reason',
    path: ['comment'],
  });
export type ApprovalDecision = z.input<typeof approvalDecisionSchema>;

export const approvalLinkParamsSchema = z.object({ token: z.string().min(10).max(1000) });
