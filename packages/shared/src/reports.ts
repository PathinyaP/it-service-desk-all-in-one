import { z } from 'zod';
import { PRIORITY } from './constants.ts';

/** File formats of list exports (FR-RPT-3). */
export const EXPORT_FORMATS = ['csv', 'xlsx'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];
export const exportFormatSchema = z.enum(EXPORT_FORMATS).default('csv');

/** Look-back windows of the dashboard and the performance table, in days. */
export const REPORT_PERIODS = [7, 30, 90] as const;
const period = z.coerce
  .number()
  .int()
  .refine((d) => (REPORT_PERIODS as readonly number[]).includes(d), 'Use 7, 30 or 90')
  .default(30);

/** Age buckets of open tickets (upper bound in days, exclusive; null = older). */
export const AGE_BUCKETS = ['1d', '3d', '7d', '30d', 'older'] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number];

// --- dashboard (FR-RPT-1) ---

export const dashboardQuerySchema = z.object({
  days: period,
  /** One team; without it every ticket in your report scope. */
  teamId: z.string().max(36).optional(),
});
export type DashboardQuery = z.input<typeof dashboardQuerySchema>;

const count = z.object({ key: z.string(), label: z.string(), count: z.number().int() });

export const dashboardSchema = z.object({
  days: z.number().int(),
  /** Open = status category NEW, OPEN or PENDING. */
  open: z.object({
    total: z.number().int(),
    byStatus: z.array(count),
    byPriority: z.array(z.object({ key: z.enum(PRIORITY), count: z.number().int() })),
    /** `key` is the team id, empty for tickets without a team. */
    byTeam: z.array(count),
    byAge: z.array(z.object({ key: z.enum(AGE_BUCKETS), count: z.number().int() })),
  }),
  /** One entry per day (org time zone), oldest first. */
  createdVsResolved: z.array(
    z.object({ date: z.string(), created: z.number().int(), resolved: z.number().int() }),
  ),
  /** SLA targets stopped in the period: met / all; null when none. */
  sla: z.object({ met: z.number().int(), total: z.number().int(), percent: z.number().nullable() }),
  /** CSAT answers in the period; average 1–5 or null. */
  csat: z.object({ responses: z.number().int(), average: z.number().nullable() }),
  /** Most frequent categories of tickets created in the period (top 5). */
  topCategories: z.array(count),
  /** Only for users who may read the budget; null otherwise or without an active plan. */
  budget: z.object({ fiscalYear: z.number().int(), usedPercent: z.number().nullable() }).nullable(),
});
export type Dashboard = z.infer<typeof dashboardSchema>;

// --- agent / team performance (FR-RPT-2) ---

export const performanceQuerySchema = z.object({
  groupBy: z.enum(['agent', 'team']).default('agent'),
  days: period,
  teamId: z.string().max(36).optional(),
  format: z.enum(['json', ...EXPORT_FORMATS]).default('json'),
});
export type PerformanceQuery = z.input<typeof performanceQuerySchema>;

export const performanceRowSchema = z.object({
  /** User or team id; empty for tickets without one. */
  id: z.string(),
  name: z.string(),
  /** Tickets resolved in the period. */
  resolved: z.number().int(),
  /** Created → first response, wall-clock minutes, over resolved tickets that had one. */
  avgFirstResponseMinutes: z.number().int().nullable(),
  /** Created → resolved, wall-clock minutes. */
  avgResolutionMinutes: z.number().int().nullable(),
});
export type PerformanceRow = z.infer<typeof performanceRowSchema>;
