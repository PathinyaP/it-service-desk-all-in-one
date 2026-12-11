import { z } from 'zod';
import { IMPACT, PRIORITY, STATUS_CATEGORIES, URGENCY } from './constants.ts';

/**
 * Service desk lists (FR-ADM-4): ticket statuses, categories, priority matrix.
 * Admin needs `settings.servicedesk.write`.
 */

const optionalId = z
  .string()
  .max(64)
  .transform((value) => (value === '' ? null : value))
  .nullable();

// --- statuses ---

export const statusInputSchema = z.object({
  label: z.string().trim().min(1).max(100),
  category: z.enum(STATUS_CATEGORIES),
  isActive: z.boolean().default(true),
  /** The status new tickets get; only for a NEW-category status. */
  isDefault: z.boolean().default(false),
});
export type StatusInput = z.input<typeof statusInputSchema>;

export const statusCreateSchema = statusInputSchema.extend({
  /** Stable key for automation and imports, e.g. `waiting_on_vendor`. Cannot change later. */
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{1,49}$/, 'Use lower-case letters, digits and _'),
});
export type StatusCreateInput = z.input<typeof statusCreateSchema>;

/** All status ids in the wanted order. */
export const statusOrderSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(200),
});

// --- categories (3 levels) ---

export const CATEGORY_MAX_DEPTH = 3;

export const categorySchema = z.object({
  id: z.string(),
  parentId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string().nullable(),
  defaultTeamId: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
  /** Resolving needs a verified identity while the identity check is on; not inherited. */
  identityCheckRequired: z.boolean(),
  /** 1 = top level. */
  depth: z.number().int(),
});
export type Category = z.infer<typeof categorySchema>;

export const categoryInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  parentId: optionalId.default(null),
  description: z
    .string()
    .trim()
    .max(2000)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  /** Lucide icon name, e.g. `printer`. */
  icon: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{0,50}$/)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
  defaultTeamId: optionalId.default(null),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  isActive: z.boolean().default(true),
  identityCheckRequired: z.boolean().default(false),
});
export type CategoryInput = z.input<typeof categoryInputSchema>;

// --- priority matrix ---

export const priorityCellSchema = z.object({
  impact: z.enum(IMPACT),
  urgency: z.enum(URGENCY),
  priority: z.enum(PRIORITY),
});
export type PriorityCell = z.infer<typeof priorityCellSchema>;

/** All nine cells (impact × urgency); a cell left out keeps its value. */
export const priorityMatrixSchema = z.object({ cells: z.array(priorityCellSchema).max(9) });
export type PriorityMatrix = z.infer<typeof priorityMatrixSchema>;
