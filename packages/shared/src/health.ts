import { z } from 'zod';

/** `GET /health` — liveness: the process is up. Never touches the database. */
export const healthResponseSchema = z.object({
  status: z.literal('ok'),
  version: z.string(),
  uptimeSeconds: z.number().nonnegative(),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

export const READINESS_CHECK_STATUSES = ['ok', 'fail'] as const;

/** `GET /ready` — readiness: dependencies (database, storage …) can serve traffic. */
export const readyResponseSchema = z.object({
  status: z.enum(READINESS_CHECK_STATUSES),
  checks: z.record(
    z.string(),
    z.object({
      status: z.enum(READINESS_CHECK_STATUSES),
      // Short reason only; never secrets or connection strings.
      detail: z.string().optional(),
    }),
  ),
});
export type ReadyResponse = z.infer<typeof readyResponseSchema>;
