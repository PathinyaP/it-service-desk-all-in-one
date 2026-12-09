import { z } from 'zod';

/**
 * Microsoft Teams, notify only (docs/08-channels.md): a Workflows "When a Teams webhook request is
 * received" flow posts our Adaptive Card to its channel. The URL carries the flow's signature, so
 * it is a secret: stored encrypted and never returned.
 */
export const teamsWebhookInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Empty on update keeps the stored URL. */
  url: z.union([z.literal(''), z.url({ protocol: /^https$/ }).max(2000)]).default(''),
  isEnabled: z.boolean().default(true),
});
export type TeamsWebhookInput = z.input<typeof teamsWebhookInputSchema>;

export const teamsWebhookSchema = z.object({
  id: z.string(),
  name: z.string(),
  isEnabled: z.boolean(),
  /** Host of the stored URL (to tell webhooks apart); the URL itself is never returned. */
  host: z.string().nullable(),
  updatedAt: z.iso.datetime(),
});
export type TeamsWebhook = z.infer<typeof teamsWebhookSchema>;

export const teamsWebhookListSchema = z.object({ items: z.array(teamsWebhookSchema) });

export const teamsTestResultSchema = z.object({
  ok: z.boolean(),
  /** What went wrong (Teams' answer), when not ok. */
  error: z.string().nullable(),
});
export type TeamsTestResult = z.infer<typeof teamsTestResultSchema>;
