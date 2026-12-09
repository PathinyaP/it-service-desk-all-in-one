import { z } from 'zod';
import { ASSET_STATUS } from './constants.ts';
import { isoDateSchema } from './sla.ts';

/**
 * Assets (basic, FR-AST-1..5): types with custom fields, assets with assignment and history,
 * links to tickets, CSV import (column mapping + dry run) and export.
 */

const id = z.string().min(1).max(64);
/** Optional text: empty or blank → null. */
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value));
const optId = id
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));
const optDate = isoDateSchema
  .or(z.literal(''))
  .nullable()
  .default(null)
  .transform((value) => (value === '' ? null : value));

export const assetStatusSchema = z.enum(ASSET_STATUS);
export type AssetStatus = z.infer<typeof assetStatusSchema>;

/** Money as text, up to 2 decimals ("1250", "1250.50"). Text keeps it exact on every database. */
export const ASSET_COST_PATTERN = /^\d{1,13}(\.\d{1,2})?$/;
export const ASSET_CURRENCY_PATTERN = /^[A-Z]{3}$/;

// --- types and their custom fields ---

export const ASSET_FIELD_KINDS = ['text', 'number', 'date', 'choice'] as const;
export type AssetFieldKind = (typeof ASSET_FIELD_KINDS)[number];

export const assetFieldDefSchema = z.object({
  /** Stable key used in stored values and CSV columns (`cf.<key>`). */
  key: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,49}$/),
  label: z.string().trim().min(1).max(100),
  kind: z.enum(ASSET_FIELD_KINDS),
  required: z.boolean().default(false),
  /** Choices for `choice`; ignored for other kinds. */
  options: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
});
export type AssetFieldDef = z.infer<typeof assetFieldDefSchema>;

export const assetFieldDefsSchema = z
  .array(assetFieldDefSchema)
  .max(30)
  .default([])
  .refine((fields) => new Set(fields.map((f) => f.key)).size === fields.length, {
    error: 'Field keys must be unique',
  })
  .refine((fields) => fields.every((f) => f.kind !== 'choice' || f.options.length > 0), {
    error: 'A choice field needs options',
  });

export const assetTypeSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  fields: z.array(assetFieldDefSchema),
  isActive: z.boolean(),
  assetCount: z.number().int(),
});
export type AssetType = z.infer<typeof assetTypeSchema>;

export const assetTypeInputSchema = z.object({
  key: z.string().regex(/^[a-z][a-z0-9_-]{0,49}$/),
  name: z.string().trim().min(1).max(100),
  fields: assetFieldDefsSchema,
  isActive: z.boolean().default(true),
});
export type AssetTypeInput = z.input<typeof assetTypeInputSchema>;

// --- assets ---

/** Custom field values by key, as text ("" clears). Checked against the type's fields. */
export const assetCustomValuesSchema = z
  .record(z.string().max(50), z.string().trim().max(1000))
  .default({});

export const assetInputSchema = z.object({
  assetTag: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  typeId: id,
  status: assetStatusSchema.default('IN_STOCK'),
  manufacturer: optText(200),
  model: optText(200),
  serialNumber: optText(200),
  assignedToId: optId,
  locationId: optId,
  purchaseDate: optDate,
  warrantyEnd: optDate,
  vendor: optText(200),
  /** Budget vendor (docs/12-it-budget.md §2); the `vendor` text stays. */
  vendorId: optId,
  cost: z
    .string()
    .trim()
    .regex(ASSET_COST_PATTERN)
    .or(z.literal(''))
    .nullable()
    .default(null)
    .transform((value) => (value === '' ? null : value)),
  currency: z.string().regex(ASSET_CURRENCY_PATTERN).default('THB'),
  notes: optText(10_000),
  customFields: assetCustomValuesSchema,
});
export type AssetInput = z.input<typeof assetInputSchema>;

const personSchema = z.object({ id: z.string(), displayName: z.string() });

export const assetSummarySchema = z.object({
  id: z.string(),
  assetTag: z.string(),
  name: z.string(),
  typeId: z.string(),
  typeName: z.string(),
  status: assetStatusSchema,
  manufacturer: z.string().nullable(),
  model: z.string().nullable(),
  serialNumber: z.string().nullable(),
  assignedTo: personSchema.nullable(),
  locationId: z.string().nullable(),
  warrantyEnd: isoDateSchema.nullable(),
  updatedAt: z.iso.datetime(),
});
export type AssetSummary = z.infer<typeof assetSummarySchema>;

export const ASSET_EVENT_KINDS = [
  'CREATED',
  'ASSIGNED',
  'RETURNED',
  'STATUS_CHANGED',
  'FIELD_CHANGED',
] as const;
export type AssetEventKind = (typeof ASSET_EVENT_KINDS)[number];

export const assetEventSchema = z.object({
  id: z.string(),
  kind: z.enum(ASSET_EVENT_KINDS),
  actor: personSchema.nullable(),
  field: z.string().nullable(),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  note: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type AssetEvent = z.infer<typeof assetEventSchema>;

export const assetTicketSchema = z.object({
  id: z.string(),
  number: z.string(),
  title: z.string(),
  linkedAt: z.iso.datetime(),
});

export const assetDetailSchema = assetSummarySchema.extend({
  purchaseDate: isoDateSchema.nullable(),
  vendor: z.string().nullable(),
  vendorId: z.string().nullable(),
  cost: z.string().nullable(),
  currency: z.string().nullable(),
  notes: z.string().nullable(),
  customFields: z.record(z.string(), z.string()),
  createdAt: z.iso.datetime(),
  events: z.array(assetEventSchema),
  /** Linked tickets, newest first (FR-AST-3). Empty for readers with `asset.read.own` only. */
  tickets: z.array(assetTicketSchema),
});
export type AssetDetail = z.infer<typeof assetDetailSchema>;

export const assetListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  typeId: id.optional(),
  status: assetStatusSchema.optional(),
  assignedToId: id.optional(),
  locationId: id.optional(),
  /** Warranty ends on or before this day (FR-AST-5 warranty-expiry list). */
  warrantyBefore: isoDateSchema.optional(),
});
export type AssetListQuery = z.input<typeof assetListQuerySchema>;

export const ticketAssetLinkSchema = z.object({ assetId: id });
export const ticketAssetParamsSchema = z.object({ id, assetId: id });

// --- CSV import / export ---

/** Fixed CSV columns; custom fields are `cf.<key>`. The export uses the same names. */
export const ASSET_IMPORT_COLUMNS = [
  'assetTag',
  'name',
  'type',
  'status',
  'manufacturer',
  'model',
  'serialNumber',
  'assignedTo',
  'location',
  'purchaseDate',
  'warrantyEnd',
  'vendor',
  'cost',
  'currency',
  'notes',
] as const;
export type AssetImportColumn = (typeof ASSET_IMPORT_COLUMNS)[number];
export const ASSET_CUSTOM_COLUMN_PREFIX = 'cf.';

export const ASSET_IMPORT_MAX_CHARS = 2_000_000;
export const ASSET_IMPORT_MAX_ROWS = 5000;

export const assetImportRequestSchema = z.object({
  csv: z.string().min(1).max(ASSET_IMPORT_MAX_CHARS),
  /**
   * Import column → header in the file. Columns left out are not imported. Without a mapping,
   * headers named like the columns are used (so an export imports back as is).
   */
  mapping: z.record(z.string().max(60), z.string().max(200)).optional(),
  /** Check only; nothing is saved. */
  dryRun: z.boolean().default(true),
});
export type AssetImportRequest = z.input<typeof assetImportRequestSchema>;

export const ASSET_IMPORT_ACTIONS = ['create', 'update', 'unchanged', 'error'] as const;

/** Why a row cannot be imported (i18n: `common:asset.import.issue.<code>`). */
export const ASSET_IMPORT_ISSUES = [
  'tag_missing',
  'tag_duplicate',
  'name_missing',
  'type_unknown',
  'status_invalid',
  'user_unknown',
  'location_unknown',
  'date_invalid',
  'cost_invalid',
  'currency_invalid',
  'field_unknown',
  'field_invalid',
  'field_required',
  'too_long',
] as const;
export type AssetImportIssue = (typeof ASSET_IMPORT_ISSUES)[number];

export const assetImportRowSchema = z.object({
  /** Line in the file (header is line 1). */
  line: z.number().int(),
  assetTag: z.string(),
  action: z.enum(ASSET_IMPORT_ACTIONS),
  issues: z.array(z.object({ code: z.enum(ASSET_IMPORT_ISSUES), column: z.string() })),
});
export type AssetImportRow = z.infer<typeof assetImportRowSchema>;

export const assetImportResultSchema = z.object({
  dryRun: z.boolean(),
  /** False when any row has an issue: then nothing was saved. */
  applied: z.boolean(),
  totals: z.object({
    create: z.number().int(),
    update: z.number().int(),
    unchanged: z.number().int(),
    error: z.number().int(),
  }),
  rows: z.array(assetImportRowSchema),
});
export type AssetImportResult = z.infer<typeof assetImportResultSchema>;
