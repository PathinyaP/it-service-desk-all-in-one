import { z } from 'zod';
import { APPROVAL_STATUS } from './constants.ts';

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

export const approvalStepInputSchema = z
  .object({
    approverType: z.enum(APPROVER_TYPES),
    /** User id for USER, team id for TEAM; empty for REQUESTER_MANAGER. */
    approverRef: optId,
    rule: z.enum(APPROVAL_RULES).default('ANY'),
  })
  .refine((s) => (s.approverType === 'REQUESTER_MANAGER') === (s.approverRef === null), {
    error: 'A user or team step needs its user or team; a manager step has none',
    path: ['approverRef'],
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

/** What the approver sees to decide: the request as the requester filled it in. */
export const approvalDetailSchema = approvalSchema.extend({
  descriptionHtml: z.string(),
  catalogItemName: z.string().nullable(),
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
