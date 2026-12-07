import { z } from 'zod';

/**
 * Canned responses (FR-TKT-8): reply templates with placeholders. Personal ones belong to their
 * owner; shared ones (`canned.manage`) are for everyone, or for one team's members.
 */
export const CANNED_PLACEHOLDERS = [
  'requester.firstName',
  'requester.name',
  'ticket.number',
  'ticket.title',
  'agent.name',
] as const;
export type CannedPlaceholder = (typeof CANNED_PLACEHOLDERS)[number];

export const cannedResponseSchema = z.object({
  id: z.string(),
  title: z.string(),
  bodyHtml: z.string(),
  isShared: z.boolean(),
  /** Shared with one team only; null = everyone (shared) or nobody else (personal). */
  teamId: z.string().nullable(),
  teamName: z.string().nullable(),
  /** The caller may change or delete it. */
  canEdit: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type CannedResponse = z.infer<typeof cannedResponseSchema>;

export const cannedInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  bodyHtml: z.string().min(1).max(100_000),
  isShared: z.boolean().default(false),
  teamId: z
    .string()
    .max(64)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});
export type CannedInput = z.input<typeof cannedInputSchema>;

export const cannedListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
});

export const cannedRenderSchema = z.object({ ticketId: z.string().min(1).max(64) });
export const cannedRenderedSchema = z.object({ html: z.string() });
