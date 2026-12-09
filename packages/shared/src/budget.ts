import { z } from 'zod';
import { BUDGET_PLAN_STATUS, BUDGET_TRANSFER_STATUS, COST_SPEND_TYPES } from './constants.ts';

/** IT budget API (`/api/v1/cost-categories|vendors`): module `budget` (docs/12-it-budget.md). */

const id = z.string().min(1).max(64);
/** Optional text: empty or blank → null. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null);

export const costSpendTypeSchema = z.enum(COST_SPEND_TYPES);
export type CostSpendType = z.infer<typeof costSpendTypeSchema>;

// --- cost categories ---

export const costCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  code: z.string(),
  spendType: costSpendTypeSchema,
  glCode: z.string().nullable(),
  parentId: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});
export type CostCategory = z.infer<typeof costCategorySchema>;

export const costCategoryInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Short code, stored upper-case (e.g. `HW`). Unique, also among deleted categories. */
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9][A-Z0-9_-]{0,29}$/, 'Use 1-30 letters, digits, - or _'),
  spendType: costSpendTypeSchema,
  glCode: optText(50),
  /** One level only: the parent must itself have no parent. */
  parentId: id
    .or(z.literal(''))
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value)),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  isActive: z.boolean().default(true),
});
export type CostCategoryInput = z.input<typeof costCategoryInputSchema>;

// --- vendors ---

export const vendorSchema = z.object({
  id: z.string(),
  name: z.string(),
  taxId: z.string().nullable(),
  branch: z.string().nullable(),
  contactName: z.string().nullable(),
  contactEmail: z.string().nullable(),
  contactPhone: z.string().nullable(),
  address: z.string().nullable(),
  notes: z.string().nullable(),
  isActive: z.boolean(),
});
export type Vendor = z.infer<typeof vendorSchema>;

export const vendorInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Thai tax ID (13 digits) or any other registration number. */
  taxId: optText(50),
  branch: optText(50),
  contactName: optText(200),
  contactEmail: z
    .string()
    .trim()
    .max(320)
    .transform((value) => (value === '' ? null : value.toLowerCase()))
    .pipe(z.email().nullable())
    .nullable()
    .default(null),
  contactPhone: optText(50),
  address: optText(2000),
  notes: optText(10_000),
  isActive: z.boolean().default(true),
});
export type VendorInput = z.input<typeof vendorInputSchema>;

// --- money and fiscal periods (pure; used by server and web) ---

/** Non-negative amount with at most 2 decimals, as text (stored as Decimal). */
export const MONEY_PATTERN = /^\d{1,13}(\.\d{1,2})?$/;

/** "1234.5" → 123450. Amounts stay below 1e15 cents, so plain numbers are exact. */
export function toCents(amount: string): number {
  const text = amount.trim();
  const negative = text.startsWith('-');
  const [whole = '0', fraction = ''] = (negative ? text.slice(1) : text).split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return negative ? -cents : cents;
}

/** 123450 → "1234.50". */
export function fromCents(cents: number): string {
  const abs = Math.abs(cents);
  return `${cents < 0 ? '-' : ''}${String(Math.floor(abs / 100))}.${String(abs % 100).padStart(2, '0')}`;
}

/** Annual amount over 12 periods: equal parts, the rounding rest in period 12. */
export function spreadEvenly(cents: number): number[] {
  const each = Math.floor(cents / 12);
  return Array.from({ length: 12 }, (_, i) => (i === 11 ? cents - each * 11 : each));
}

/** Calendar month (1–12) of a period (1–12) when the FY starts in `startMonth`. */
export function periodMonth(period: number, startMonth: number): number {
  return ((startMonth - 1 + period - 1) % 12) + 1;
}

/** FY (named by its end year) and period of a UTC date. */
export function fiscalPeriodOf(
  date: Date,
  startMonth: number,
): { fiscalYear: number; period: number } {
  const month = date.getUTCMonth() + 1;
  const year = date.getUTCFullYear();
  return {
    fiscalYear: startMonth === 1 || month < startMonth ? year : year + 1,
    period: ((month - startMonth + 12) % 12) + 1,
  };
}

const money = z
  .string()
  .trim()
  .regex(MONEY_PATTERN, 'Use an amount like 1234.50')
  .transform((value) => fromCents(toCents(value)));
const optId = id
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const person = z.object({ id: z.string(), displayName: z.string() });

// --- plans, lines, transfers ---

export const budgetPlanStatusSchema = z.enum(BUDGET_PLAN_STATUS);
export type BudgetPlanStatus = z.infer<typeof budgetPlanStatusSchema>;
export const budgetTransferStatusSchema = z.enum(BUDGET_TRANSFER_STATUS);
export type BudgetTransferStatus = z.infer<typeof budgetTransferStatusSchema>;

export const budgetPlanSummarySchema = z.object({
  id: z.string(),
  fiscalYear: z.number().int(),
  version: z.number().int(),
  name: z.string(),
  status: budgetPlanStatusSchema,
  /** Highest APPROVED or LOCKED version of its year. */
  isActive: z.boolean(),
  /** Sum of the lines' planned annual amounts. */
  totalAmount: z.string(),
  lineCount: z.number().int(),
  approvedAt: z.iso.datetime().nullable(),
  lockedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type BudgetPlanSummary = z.infer<typeof budgetPlanSummarySchema>;

export const budgetLineSchema = z.object({
  id: z.string(),
  categoryId: z.string(),
  categoryCode: z.string(),
  categoryName: z.string(),
  departmentId: z.string(),
  departmentName: z.string(),
  costCentreCode: z.string().nullable(),
  description: z.string().nullable(),
  annualAmount: z.string(),
  /** Planned amount per period 1–12. */
  periods: z.array(z.string()).length(12),
  /** Planned plus approved transfers in, minus approved transfers out. */
  currentAmount: z.string(),
  currentPeriods: z.array(z.string()).length(12),
  owner: person.nullable(),
  systemId: z.string().nullable(),
  systemName: z.string().nullable(),
  notes: z.string().nullable(),
});
export type BudgetLine = z.infer<typeof budgetLineSchema>;

export const budgetTransferSchema = z.object({
  id: z.string(),
  fromLineId: z.string(),
  toLineId: z.string(),
  period: z.number().int(),
  amount: z.string(),
  reason: z.string().nullable(),
  status: budgetTransferStatusSchema,
  requestedBy: person.nullable(),
  decidedBy: person.nullable(),
  decidedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type BudgetTransfer = z.infer<typeof budgetTransferSchema>;

export const budgetPlanDetailSchema = budgetPlanSummarySchema.extend({
  /** Setting `budget.fiscalYearStartMonth`, to name the periods. */
  fiscalYearStartMonth: z.number().int(),
  notes: z.string().nullable(),
  approvedBy: person.nullable(),
  lines: z.array(budgetLineSchema),
  transfers: z.array(budgetTransferSchema),
});
export type BudgetPlanDetail = z.infer<typeof budgetPlanDetailSchema>;

export const budgetPlanListQuerySchema = z.object({
  fiscalYear: z.coerce.number().int().min(2000).max(2100).optional(),
});

/**
 * A new DRAFT plan. `ACTIVE`: next version of the year's active plan (current amounts).
 * `PREVIOUS_YEAR`: lines of last year's active plan, amounts only with `copyAmounts`.
 */
export const BUDGET_PLAN_SOURCES = ['EMPTY', 'PREVIOUS_YEAR', 'ACTIVE'] as const;
export const budgetPlanCreateSchema = z.object({
  fiscalYear: z.number().int().min(2000).max(2100),
  name: z.string().trim().min(1).max(200),
  notes: optText(10_000),
  source: z.enum(BUDGET_PLAN_SOURCES).default('EMPTY'),
  copyAmounts: z.boolean().default(true),
});
export type BudgetPlanCreate = z.input<typeof budgetPlanCreateSchema>;

export const budgetPlanUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200),
  notes: optText(10_000),
});

export const budgetLineInputSchema = z
  .object({
    categoryId: id,
    departmentId: id,
    description: optText(450),
    annualAmount: money,
    /** 12 amounts summing to `annualAmount`; left out = spread evenly. */
    periods: z.array(money).length(12).optional(),
    ownerUserId: optId,
    systemId: optId,
    notes: optText(10_000),
  })
  .refine(
    (line) =>
      !line.periods ||
      line.periods.reduce((sum, p) => sum + toCents(p), 0) === toCents(line.annualAmount),
    { path: ['periods'], error: 'The periods must add up to the annual amount' },
  );
export type BudgetLineInput = z.input<typeof budgetLineInputSchema>;

export const budgetTransferInputSchema = z
  .object({
    fromLineId: id,
    toLineId: id,
    period: z.number().int().min(1).max(12),
    amount: money.refine((value) => toCents(value) > 0, 'Must be more than zero'),
    reason: optText(2000),
  })
  .refine((t) => t.fromLineId !== t.toLineId, {
    path: ['toLineId'],
    error: 'Pick another line',
  });
export type BudgetTransferInput = z.input<typeof budgetTransferInputSchema>;

// --- line import (CSV/XLSX, first sheet) ---

export const BUDGET_IMPORT_PERIOD_COLUMNS = [
  'p1',
  'p2',
  'p3',
  'p4',
  'p5',
  'p6',
  'p7',
  'p8',
  'p9',
  'p10',
  'p11',
  'p12',
] as const;
export const BUDGET_IMPORT_COLUMNS = [
  'category',
  'department',
  'description',
  'annualAmount',
  'owner',
  'system',
  'notes',
  ...BUDGET_IMPORT_PERIOD_COLUMNS,
] as const;
export type BudgetImportColumn = (typeof BUDGET_IMPORT_COLUMNS)[number];
export const BUDGET_IMPORT_MAX_ROWS = 2000;
/** Why a row cannot be imported (i18n: `common:budget.import.issue.<code>`). */
export const BUDGET_IMPORT_ISSUES = [
  'category_unknown',
  'department_unknown',
  'owner_unknown',
  'system_unknown',
  'amount_invalid',
  'periods_mismatch',
  'too_long',
] as const;
export type BudgetImportIssue = (typeof BUDGET_IMPORT_ISSUES)[number];

export const budgetImportRequestSchema = z.object({
  format: z.enum(['CSV', 'XLSX']).default('CSV'),
  /** CSV text, or the XLSX file as base64. */
  content: z.string().min(1).max(4_000_000),
  /** Import column → header in the file. Without it, headers equal to the column names are used. */
  mapping: z.partialRecord(z.enum(BUDGET_IMPORT_COLUMNS), z.string().max(200)).optional(),
  /** Check only; nothing is saved. */
  dryRun: z.boolean().default(true),
});
export type BudgetImportRequest = z.input<typeof budgetImportRequestSchema>;

export const budgetImportResultSchema = z.object({
  dryRun: z.boolean(),
  /** False when any row has an issue: then nothing was saved. */
  applied: z.boolean(),
  header: z.array(z.string()),
  mapping: z.partialRecord(z.enum(BUDGET_IMPORT_COLUMNS), z.string()),
  rows: z.array(
    z.object({
      line: z.number().int(),
      action: z.enum(['create', 'error']),
      annualAmount: z.string().nullable(),
      issues: z.array(z.object({ code: z.enum(BUDGET_IMPORT_ISSUES), column: z.string() })),
    }),
  ),
});
export type BudgetImportResult = z.infer<typeof budgetImportResultSchema>;
