import { z } from 'zod';
import { addMonths, TERM_MONTHS, type RecurringFrequency } from './expenses.ts';

/** Budget reports (`/api/v1/budget-reports/<name>`): module `budget` (docs/12-it-budget.md §4). */

export const BUDGET_REPORTS = [
  'budget-vs-actual',
  'variance',
  'forecast',
  'renewals',
  'top-vendors',
  'cost-per-asset',
  'cost-per-system',
] as const;
export type BudgetReportName = (typeof BUDGET_REPORTS)[number];

/** Reports that `expense.read|manage` may see without `budget.read`. */
export const EXPENSE_READABLE_REPORTS: readonly BudgetReportName[] = [
  'renewals',
  'top-vendors',
  'cost-per-asset',
];

export const BUDGET_REPORT_GROUPS = ['line', 'category', 'costCentre', 'month'] as const;
export type BudgetReportGroup = (typeof BUDGET_REPORT_GROUPS)[number];

export const budgetReportQuerySchema = z.object({
  /** Default: the current fiscal year. */
  fiscalYear: z.coerce.number().int().min(2000).max(2100).optional(),
  /** budget-vs-actual only. */
  groupBy: z.enum(BUDGET_REPORT_GROUPS).default('line'),
  /** budget-vs-actual only. */
  spendType: z.enum(['CAPEX', 'OPEX']).optional(),
  /** renewals only. */
  days: z.coerce.number().int().min(1).max(366).default(90),
  format: z.enum(['json', 'csv', 'xlsx']).default('json'),
});
export type BudgetReportQuery = z.input<typeof budgetReportQuerySchema>;

const cell = z.union([z.string(), z.number(), z.null()]);

/**
 * One report as a table. Money is decimal text in base currency; `columns` are the keys of each
 * row in order (labels: `common:budgetReport.column.<key>`). `totals` sums the money columns.
 */
export const budgetReportSchema = z.object({
  report: z.enum(BUDGET_REPORTS),
  fiscalYear: z.number().int().nullable(),
  baseCurrency: z.string(),
  columns: z.array(z.string()),
  rows: z.array(z.record(z.string(), cell)),
  totals: z.record(z.string(), cell).nullable(),
});
export type BudgetReport = z.infer<typeof budgetReportSchema>;

// --- pure maths (server, tests) ---

/** Share of `budget` used, one decimal; null without a budget. */
export function usedPercent(usedCents: number, budgetCents: number): number | null {
  return budgetCents > 0 ? Math.round((usedCents * 1000) / budgetCents) / 10 : null;
}

/**
 * Periods of `fiscalYear` that have started by `today`: 12 for a past year, 0 for a future one,
 * else the current period.
 */
export function elapsedPeriods(fiscalYear: number, startMonth: number, today: string): number {
  const [y = 0, m = 1] = today.split('-').map(Number);
  const currentFy = startMonth === 1 || m < startMonth ? y : y + 1;
  if (fiscalYear < currentFy) return 12;
  if (fiscalYear > currentFy) return 0;
  return ((m - startMonth + 12) % 12) + 1;
}

/** First and last day (`yyyy-mm-dd`) of a fiscal year named by its end year. */
export function fiscalYearRange(fiscalYear: number, startMonth: number): [string, string] {
  const startYear = startMonth === 1 ? fiscalYear : fiscalYear - 1;
  const first = `${String(startYear)}-${String(startMonth).padStart(2, '0')}-01`;
  const next = addMonths(first, 12);
  const last = new Date(Date.parse(`${next}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  return [first, last];
}

/** Charge dates of a recurring cost from `from` to `to` (both included), up to `end`. */
export function chargesBetween(
  start: string,
  frequency: RecurringFrequency,
  from: string,
  to: string,
  end: string | null,
): string[] {
  const term = TERM_MONTHS[frequency];
  const out: string[] = [];
  for (let k = 0; ; k += 1) {
    const charge = addMonths(start, k * term);
    if (charge > to || (end !== null && charge > end)) return out;
    if (charge >= from) out.push(charge);
  }
}
