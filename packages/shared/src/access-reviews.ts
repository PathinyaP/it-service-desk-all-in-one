import { z } from 'zod';
import {
  ACCESS_REVIEW_DECISIONS,
  ACCESS_REVIEW_STATUS,
  ACCESS_REVIEWER_RULES,
  STATUS_CATEGORIES,
} from './constants.ts';
import { isoDateSchema } from './sla.ts';

/**
 * Access review campaigns (docs/11 §3.2, FR-AUD-8): a snapshot of active grants in scope, one
 * item per grant, decided by a reviewer; remove/modify decisions raise a follow-up ticket.
 */

const id = z.string().min(1).max(64);
const personSchema = z.object({ id: z.string(), displayName: z.string() });

export const accessReviewStatusSchema = z.enum(ACCESS_REVIEW_STATUS);
export type AccessReviewStatus = z.infer<typeof accessReviewStatusSchema>;
export const accessReviewerRuleSchema = z.enum(ACCESS_REVIEWER_RULES);
export type AccessReviewerRule = z.infer<typeof accessReviewerRuleSchema>;
export const accessReviewDecisionSchema = z.enum(ACCESS_REVIEW_DECISIONS);
export type AccessReviewDecision = z.infer<typeof accessReviewDecisionSchema>;

export const accessReviewScopeSchema = z.object({
  /** Systems to review; empty = every active system. */
  systemIds: z.array(id).max(200).default([]),
  privilegedOnly: z.boolean().default(false),
});
export type AccessReviewScope = z.infer<typeof accessReviewScopeSchema>;

export const accessReviewInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    scope: accessReviewScopeSchema.default({ systemIds: [], privilegedOnly: false }),
    reviewerRule: accessReviewerRuleSchema.default('SYSTEM_OWNER'),
    /** The reviewer for NAMED; for the other rules, who reviews when the rule finds nobody. */
    reviewerId: id
      .or(z.literal(''))
      .nullable()
      .default(null)
      .transform((value) => (value === '' ? null : value)),
    dueAt: isoDateSchema,
  })
  .refine((c) => c.reviewerRule !== 'NAMED' || c.reviewerId !== null, {
    error: 'A named reviewer is needed',
    path: ['reviewerId'],
  });
export type AccessReviewInput = z.input<typeof accessReviewInputSchema>;

const ticketRefSchema = z.object({
  id: z.string(),
  number: z.string(),
  statusCategory: z.enum(STATUS_CATEGORIES),
  resolvedAt: z.string().nullable(),
});

export const accessReviewItemSchema = z.object({
  id: z.string(),
  campaignId: z.string(),
  campaignName: z.string(),
  dueAt: isoDateSchema,
  grantId: z.string(),
  system: z.object({ id: z.string(), name: z.string() }),
  accountName: z.string(),
  user: personSchema.nullable(),
  roleName: z.string(),
  isPrivileged: z.boolean(),
  reviewer: personSchema,
  decision: accessReviewDecisionSchema.nullable(),
  comment: z.string().nullable(),
  decidedAt: z.string().nullable(),
  followUpTicket: ticketRefSchema.nullable(),
});
export type AccessReviewItem = z.infer<typeof accessReviewItemSchema>;

export const accessReviewSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  status: accessReviewStatusSchema,
  scope: accessReviewScopeSchema,
  reviewerRule: accessReviewerRuleSchema,
  reviewer: personSchema.nullable(),
  startAt: z.string().nullable(),
  dueAt: isoDateSchema,
  closedAt: z.string().nullable(),
  createdBy: personSchema.nullable(),
  createdAt: z.string(),
  totals: z.object({
    items: z.number().int(),
    /** Items with a final decision (not empty, not NOT_SURE). */
    decided: z.number().int(),
    removals: z.number().int(),
    /** Follow-up tickets not yet resolved or closed. */
    openFollowUps: z.number().int(),
  }),
});
export type AccessReviewSummary = z.infer<typeof accessReviewSummarySchema>;

export const accessReviewDetailSchema = accessReviewSummarySchema.extend({
  items: z.array(accessReviewItemSchema),
});
export type AccessReviewDetail = z.infer<typeof accessReviewDetailSchema>;

export const accessReviewDecideSchema = z
  .object({
    itemIds: z.array(id).min(1).max(500),
    decision: accessReviewDecisionSchema,
    comment: z
      .string()
      .trim()
      .max(2000)
      .nullable()
      .default(null)
      .transform((value) => (value === '' ? null : value)),
  })
  .refine((d) => !['REMOVE', 'MODIFY'].includes(d.decision) || d.comment !== null, {
    error: 'Say what to remove or change',
    path: ['comment'],
  });
export type AccessReviewDecideInput = z.input<typeof accessReviewDecideSchema>;
