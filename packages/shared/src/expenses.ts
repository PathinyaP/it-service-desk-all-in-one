import { z } from 'zod';
import { fromCents, MONEY_PATTERN, toCents } from './budget.ts';
import {
  COMMITMENT_STATUS,
  EXPENSE_STATUS,
  RECURRING_COST_STATUS,
  RECURRING_FREQUENCY,
} from './constants.ts';
import { fileViewSchema } from './files.ts';

/** Expense register API (`/api/v1/expenses`): module `budget` (docs/12-it-budget.md §3.3). */

const id = z.string().min(1).max(64);
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null);
const optId = id
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const money = z
  .string()
  .trim()
  .regex(MONEY_PATTERN, 'Use an amount like 1234.50')
  .transform((value) => fromCents(toCents(value)));
const person = z.object({ id: z.string(), displayName: z.string() });

// --- pure helpers (server and web) ---

/** Manual exchange rate to the base currency: more than 0, up to 6 decimals. */
export const FX_PATTERN = /^\d{1,6}(\.\d{1,6})?$/;

/** Net amount in base currency cents: net × rate, rounded half up. */
export function toBaseCents(netCents: number, fxRate: string): number {
  const [whole = '0', fraction = ''] = fxRate.trim().split('.');
  const micro = BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'));
  return Number((BigInt(netCents) * micro + 500_000n) / 1_000_000n);
}

/**
 * Date text of an import cell as `yyyy-mm-dd`: ISO (also with a time, as XLSX dates come), or
 * day first `dd/mm/yyyy`, `dd.mm.yyyy`, `dd-mm-yyyy` (SAP and Thai exports). Null when not a date.
 */
export function parseImportDate(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:T[\d:.]+Z?)?$/.exec(value);
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]]
    : dayFirst
      ? [dayFirst[3], dayFirst[2], dayFirst[1]]
      : [];
  if (!y || !m || !d) return null;
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  if (date.getUTCMonth() !== Number(m) - 1 || date.getUTCDate() !== Number(d)) return null;
  return date.toISOString().slice(0, 10);
}

// --- expenses ---

export const expenseStatusSchema = z.enum(EXPENSE_STATUS);
export type ExpenseStatus = z.infer<typeof expenseStatusSchema>;

export const expenseSchema = z.object({
  id: z.string(),
  /** `yyyy-mm-dd`. */
  expenseDate: z.string(),
  fiscalYear: z.number().int(),
  period: z.number().int(),
  vendorId: z.string().nullable(),
  vendorName: z.string().nullable(),
  invoiceNo: z.string().nullable(),
  poNo: z.string().nullable(),
  description: z.string(),
  categoryId: z.string(),
  categoryCode: z.string(),
  categoryName: z.string(),
  departmentId: z.string(),
  departmentName: z.string(),
  costCentreCode: z.string().nullable(),
  budgetLineId: z.string().nullable(),
  amountNet: z.string(),
  vatAmount: z.string(),
  whtAmount: z.string(),
  currency: z.string(),
  fxRate: z.string(),
  amountBase: z.string(),
  status: expenseStatusSchema,
  voidReason: z.string().nullable(),
  ticketId: z.string().nullable(),
  ticketNumber: z.string().nullable(),
  assetId: z.string().nullable(),
  assetTag: z.string().nullable(),
  recurringCostId: z.string().nullable(),
  createdBy: person.nullable(),
  createdAt: z.string(),
});
export type Expense = z.infer<typeof expenseSchema>;

export const expenseDetailSchema = expenseSchema.extend({
  attachments: z.array(fileViewSchema),
});
export type ExpenseDetail = z.infer<typeof expenseDetailSchema>;

const expenseFields = {
  expenseDate: z.iso.date(),
  /** Posting period; both or neither. Default: the period of `expenseDate`. */
  fiscalYear: z.number().int().min(2000).max(2100).nullable().default(null),
  period: z.number().int().min(1).max(12).nullable().default(null),
  vendorId: optId,
  /** Shown when no vendor record is picked; taken from the vendor otherwise. */
  vendorName: optText(200),
  invoiceNo: optText(100),
  poNo: optText(100),
  description: z.string().trim().min(1).max(450),
  categoryId: id,
  departmentId: id,
  budgetLineId: optId,
  amountNet: money,
  vatAmount: money.default('0.00'),
  whtAmount: money.default('0.00'),
  /** ISO code; empty = base currency. */
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^([A-Z]{3})?$/, 'Use a 3-letter currency code')
    .default(''),
  fxRate: z
    .string()
    .trim()
    .regex(FX_PATTERN, 'Use a rate like 35.25')
    .refine((value) => Number(value) > 0, 'Must be more than zero')
    .default('1'),
  ticketId: optId,
  assetId: optId,
  /** The recurring cost this pays ("Record this period"). */
  recurringCostId: optId,
  /** Pending uploads (`POST /api/v1/files`) to attach. */
  attachmentIds: z.array(id).max(20).default([]),
};
const samePeriodFields = (e: { fiscalYear: number | null; period: number | null }) =>
  (e.fiscalYear === null) === (e.period === null);
const periodMessage = { path: ['period'], error: 'Give both fiscal year and period, or neither' };

export const expenseCreateSchema = z
  .object({ ...expenseFields, status: z.enum(['DRAFT', 'RECORDED']).default('RECORDED') })
  .refine(samePeriodFields, periodMessage);
export type ExpenseCreate = z.input<typeof expenseCreateSchema>;

export const expenseUpdateSchema = z.object(expenseFields).refine(samePeriodFields, periodMessage);
export type ExpenseUpdate = z.input<typeof expenseUpdateSchema>;

export const expenseVoidSchema = z.object({ reason: z.string().trim().min(1).max(2000) });

export const expenseListQuerySchema = z.object({
  fiscalYear: z.coerce.number().int().min(2000).max(2100).optional(),
  period: z.coerce.number().int().min(1).max(12).optional(),
  vendorId: id.optional(),
  categoryId: id.optional(),
  departmentId: id.optional(),
  budgetLineId: id.optional(),
  ticketId: id.optional(),
  assetId: id.optional(),
  recurringCostId: id.optional(),
  status: expenseStatusSchema.optional(),
  /** Invoice no., PO no., vendor name or description contains. */
  q: z.string().trim().max(200).optional(),
});
export type ExpenseListQuery = z.infer<typeof expenseListQuerySchema>;

/** Lines of the active plan for a category + cost centre + year, to pick (and check) a line. */
export const expenseLineQuerySchema = z.object({
  categoryId: id,
  departmentId: id,
  fiscalYear: z.coerce.number().int().min(2000).max(2100),
});

export const expenseLineOptionSchema = z.object({
  id: z.string(),
  description: z.string().nullable(),
  /** Current budget of the year (planned + approved transfers). */
  currentAmount: z.string(),
  /** Recorded expenses on the line. */
  actualAmount: z.string(),
  /** Outstanding part of open commitments on the line. */
  committedAmount: z.string(),
  /** Current − actual − committed; may be negative. */
  availableAmount: z.string(),
});
export type ExpenseLineOption = z.infer<typeof expenseLineOptionSchema>;

// --- recurring costs (docs/12 §3.4) ---

export const recurringFrequencySchema = z.enum(RECURRING_FREQUENCY);
export type RecurringFrequency = z.infer<typeof recurringFrequencySchema>;
export const recurringCostStatusSchema = z.enum(RECURRING_COST_STATUS);
export type RecurringCostStatus = z.infer<typeof recurringCostStatusSchema>;

export const TERM_MONTHS: Record<RecurringFrequency, number> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  HALF_YEARLY: 6,
  YEARLY: 12,
};

/** `yyyy-mm-dd` plus whole months; a day past the month's end becomes its last day. */
export function addMonths(date: string, months: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** First renewal date after `today`, whole terms from `renewal` (kept when already after). */
export function renewalAfter(
  renewal: string,
  frequency: RecurringFrequency,
  today: string,
): string {
  const term = TERM_MONTHS[frequency];
  let next = renewal;
  for (let k = 1; next <= today; k += 1) next = addMonths(renewal, k * term);
  return next;
}

/**
 * The charge of `today`'s month: charges fall on `start` and every term after it, up to `end`.
 * Null when no charge falls in this month on or before `today`.
 */
export function chargeInMonth(
  start: string,
  frequency: RecurringFrequency,
  today: string,
  end: string | null,
): string | null {
  const term = TERM_MONTHS[frequency];
  const [sy = 0, sm = 0] = start.split('-').map(Number);
  const [ty = 0, tm = 0] = today.split('-').map(Number);
  const months = (ty - sy) * 12 + (tm - sm);
  if (months < 0 || months % term !== 0) return null;
  const charge = addMonths(start, months);
  return charge <= today && (end === null || charge <= end) ? charge : null;
}

export const recurringCostSchema = z.object({
  id: z.string(),
  name: z.string(),
  vendorId: z.string().nullable(),
  vendorName: z.string().nullable(),
  categoryId: z.string(),
  categoryCode: z.string(),
  categoryName: z.string(),
  departmentId: z.string(),
  departmentName: z.string(),
  costCentreCode: z.string().nullable(),
  systemId: z.string().nullable(),
  systemName: z.string().nullable(),
  assetId: z.string().nullable(),
  assetTag: z.string().nullable(),
  /** One term's charge in `currency`. */
  amount: z.string(),
  currency: z.string(),
  fxRate: z.string(),
  /** One term's charge in base currency. */
  amountBase: z.string(),
  frequency: recurringFrequencySchema,
  /** `yyyy-mm-dd`. */
  startDate: z.string(),
  endDate: z.string().nullable(),
  nextRenewalDate: z.string(),
  noticeDays: z.number().int(),
  autoRenew: z.boolean(),
  owner: person.nullable(),
  status: recurringCostStatusSchema,
  notes: z.string().nullable(),
  createdAt: z.string(),
});
export type RecurringCost = z.infer<typeof recurringCostSchema>;

export const recurringCostInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    vendorId: optId,
    /** Shown when no vendor record is picked; taken from the vendor otherwise. */
    vendorName: optText(200),
    categoryId: id,
    departmentId: id,
    systemId: optId,
    assetId: optId,
    amount: money,
    /** ISO code; empty = base currency. */
    currency: expenseFields.currency,
    fxRate: expenseFields.fxRate,
    frequency: recurringFrequencySchema,
    startDate: z.iso.date(),
    endDate: z.iso.date().or(z.literal('')).nullable().default(null),
    nextRenewalDate: z.iso.date(),
    noticeDays: z.number().int().min(0).max(365).default(60),
    autoRenew: z.boolean().default(false),
    ownerUserId: optId,
    status: recurringCostStatusSchema.default('ACTIVE'),
    notes: optText(10_000),
  })
  .transform((value) => ({ ...value, endDate: value.endDate === '' ? null : value.endDate }))
  .refine((value) => value.endDate === null || value.endDate >= value.startDate, {
    path: ['endDate'],
    error: 'Must not be before the start date',
  });
export type RecurringCostInput = z.input<typeof recurringCostInputSchema>;

export const recurringCostListQuerySchema = z.object({
  status: recurringCostStatusSchema.optional(),
});

// --- commitments (docs/12 §3.2) ---

export const commitmentStatusSchema = z.enum(COMMITMENT_STATUS);
export type CommitmentStatus = z.infer<typeof commitmentStatusSchema>;

export const commitmentSchema = z.object({
  id: z.string(),
  ticketId: z.string(),
  ticketNumber: z.string().nullable(),
  budgetLineId: z.string(),
  lineName: z.string(),
  amountBase: z.string(),
  /** Amount minus RECORDED expenses on the ticket (0 when not OPEN). */
  outstanding: z.string(),
  status: commitmentStatusSchema,
  createdAt: z.string(),
  closedAt: z.string().nullable(),
  closedBy: person.nullable(),
});
export type Commitment = z.infer<typeof commitmentSchema>;

export const commitmentListQuerySchema = z.object({
  ticketId: id.optional(),
  budgetLineId: id.optional(),
  status: commitmentStatusSchema.optional(),
});
export type CommitmentListQuery = z.infer<typeof commitmentListQuerySchema>;

/** Estimated cost of a request, in base currency. */
export const ticketEstimateSchema = z.object({ estimatedCost: money });

/** Budget settings the expense form needs (readable with `expense.read|manage`). */
export const expenseSettingsSchema = z.object({
  baseCurrency: z.string(),
  fiscalYearStartMonth: z.number().int(),
  vatRates: z.array(z.number()),
  whtRates: z.array(z.number()),
});
export type ExpenseSettings = z.infer<typeof expenseSettingsSchema>;

// --- import ---

export const EXPENSE_IMPORT_COLUMNS = [
  'expenseDate',
  'vendor',
  'invoiceNo',
  'poNo',
  'description',
  'category',
  'department',
  'amountNet',
  'vatAmount',
  'whtAmount',
  'currency',
  'fxRate',
] as const;
export type ExpenseImportColumn = (typeof EXPENSE_IMPORT_COLUMNS)[number];
export const EXPENSE_IMPORT_MAX_ROWS = 5000;
/** Why a row is not imported (i18n: `common:expense.import.issue.<code>`). */
export const EXPENSE_IMPORT_ISSUES = [
  'date_invalid',
  'category_unknown',
  'department_unknown',
  'description_missing',
  'amount_invalid',
  'currency_invalid',
  'fx_invalid',
  'too_long',
  'duplicate',
] as const;
export type ExpenseImportIssue = (typeof EXPENSE_IMPORT_ISSUES)[number];

export const expenseImportRequestSchema = z.object({
  format: z.enum(['CSV', 'XLSX']).default('CSV'),
  /** CSV text, or the XLSX file as base64. */
  content: z.string().min(1).max(8_000_000),
  fileName: optText(255),
  /** Import column → header in the file. Without it, headers equal to the column names are used. */
  mapping: z.partialRecord(z.enum(EXPENSE_IMPORT_COLUMNS), z.string().max(200)).optional(),
  /** Check only; nothing is saved. */
  dryRun: z.boolean().default(true),
});
export type ExpenseImportRequest = z.input<typeof expenseImportRequestSchema>;

export const expenseImportResultSchema = z.object({
  dryRun: z.boolean(),
  /** False when any row has an error: then nothing was saved. Duplicates are skipped. */
  applied: z.boolean(),
  header: z.array(z.string()),
  mapping: z.partialRecord(z.enum(EXPENSE_IMPORT_COLUMNS), z.string()),
  totals: z.object({ create: z.number(), skip: z.number(), error: z.number() }),
  rows: z.array(
    z.object({
      line: z.number().int(),
      action: z.enum(['create', 'skip', 'error']),
      amountBase: z.string().nullable(),
      /** Set when exactly one line of the active plan fits category + cost centre. */
      budgetLineId: z.string().nullable(),
      issues: z.array(z.object({ code: z.enum(EXPENSE_IMPORT_ISSUES), column: z.string() })),
    }),
  ),
});
export type ExpenseImportResult = z.infer<typeof expenseImportResultSchema>;
