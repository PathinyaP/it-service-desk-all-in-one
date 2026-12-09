import { z } from 'zod';
import { COST_SPEND_TYPES } from './constants.ts';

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
