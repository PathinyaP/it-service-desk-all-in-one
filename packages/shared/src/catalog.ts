import { z } from 'zod';
import { fromCents, MONEY_PATTERN, toCents } from './budget.ts';
import { BUDGET_CHECK_MODES } from './constants.ts';
import { V1_TICKET_TYPES } from './tickets.ts';

// Service catalogue (FR-PRT-3): services → items, each with a form built in the admin console.
// The form schema and `formAnswersSchema()` are shared so the browser checks answers the same way
// the server does.

const id = z.string().min(1).max(64);
const optionalId = z
  .string()
  .max(64)
  .transform((value) => (value === '' ? null : value))
  .nullable();
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null);

// --- form schema ---

/** Asset picker comes with assets (M9). */
export const FORM_FIELD_TYPES = [
  'text',
  'textarea',
  'number',
  'date',
  'select',
  'multiselect',
  'checkbox',
  'user',
  /** Roles in the system register (onboarding/offboarding); the answer is role ids. */
  'systems',
  /** The person leaving: makes the request an offboarding ticket with a leaver check. */
  'leaver',
  'file',
  'section',
  'info',
] as const;
export type FormFieldType = (typeof FORM_FIELD_TYPES)[number];

/** Layout only: no answer. */
export const isInputField = (field: { type: FormFieldType }): boolean =>
  field.type !== 'section' && field.type !== 'info';

export const FORM_MAX_FILES = 5;
const fieldKey = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,49}$/, {
  error: 'Start with a lower-case letter; letters, digits and _ only',
});

export const formOptionSchema = z.object({
  value: z.string().trim().min(1).max(100),
  label: z.string().trim().min(1).max(200),
});

export const formFieldSchema = z.object({
  key: fieldKey,
  type: z.enum(FORM_FIELD_TYPES),
  /** Section title or info text for layout fields. */
  label: z.string().trim().min(1).max(500),
  help: z.string().trim().max(500).default(''),
  required: z.boolean().default(false),
  /** Select and multi-select only. */
  options: z.array(formOptionSchema).max(50).default([]),
  /** Show only when an earlier field has this answer (checkbox: `true`/`false`). */
  showIf: z
    .object({ field: fieldKey, equals: z.string().max(100) })
    .nullable()
    .default(null),
});
export type FormField = z.infer<typeof formFieldSchema>;

export const formSchemaSchema = z
  .object({ fields: z.array(formFieldSchema).max(50) })
  .superRefine((form, ctx) => {
    const seen = new Map<string, FormField>();
    form.fields.forEach((field, index) => {
      const at = (path: string, message: string) => {
        ctx.addIssue({ code: 'custom', path: ['fields', index, path], message });
      };
      if (seen.has(field.key)) at('key', 'Used by another field');
      if (field.type === 'leaver' && [...seen.values()].some((f) => f.type === 'leaver')) {
        at('type', 'Only one person-leaving question per form');
      }
      const choice = field.type === 'select' || field.type === 'multiselect';
      if (choice && field.options.length === 0) at('options', 'Add at least one option');
      if (new Set(field.options.map((o) => o.value)).size !== field.options.length) {
        at('options', 'Option values must differ');
      }
      if (field.showIf) {
        // Earlier fields only: no cycles, and the form reads top to bottom.
        const source = seen.get(field.showIf.field);
        if (!source || !isInputField(source)) at('showIf', 'Pick an earlier question');
      }
      seen.set(field.key, field);
    });
  });
export type FormSchema = z.infer<typeof formSchemaSchema>;
export type FormSchemaInput = z.input<typeof formSchemaSchema>;

export type FormAnswer = string | number | boolean | string[];
export type FormAnswers = Record<string, FormAnswer>;

const isEmpty = (value: unknown) =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0);

function matches(answer: FormAnswer | undefined, equals: string): boolean {
  if (answer === undefined) return false;
  return Array.isArray(answer) ? answer.includes(equals) : String(answer) === equals;
}

/** Whether a field shows, given the answers so far (a hidden source hides its dependants too). */
export function isFieldVisible(field: FormField, answers: Readonly<FormAnswers>): boolean {
  return field.showIf === null || matches(answers[field.showIf.field], field.showIf.equals);
}

/** Fields to show for answers being typed (stale answers of hidden fields count as unanswered). */
export function visibleFields(
  form: FormSchema,
  answers: Readonly<Record<string, unknown>>,
): FormField[] {
  const shown: FormAnswers = {};
  return form.fields.filter((field) => {
    if (!isFieldVisible(field, shown)) return false;
    const answer = answers[field.key] as FormAnswer | undefined;
    // Like the server: an unticked checkbox is `false`.
    const value = field.type === 'checkbox' ? (answer ?? false) : answer;
    if (value !== undefined) shown[field.key] = value;
    return true;
  });
}

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (value) => {
      // Round trip: rejects 2026-02-30, which Date would roll over to March.
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
    },
    { error: 'Not a date' },
  );

function answerSchema(field: FormField): z.ZodType<FormAnswer> {
  const values = field.options.map((o) => o.value);
  switch (field.type) {
    case 'textarea':
      return z.string().trim().max(5000);
    case 'number':
      return z.number();
    case 'date':
      return isoDate;
    case 'select':
      return z.string().refine((value) => values.includes(value), { error: 'Pick an option' });
    case 'multiselect':
      return z
        .array(z.string().refine((value) => values.includes(value), { error: 'Pick an option' }))
        .max(50)
        .transform((list) => [...new Set(list)]);
    case 'checkbox':
      return z.boolean();
    case 'user':
    case 'leaver':
      return id;
    case 'systems':
      return z
        .array(id)
        .max(50)
        .transform((list) => [...new Set(list)]);
    case 'file':
      return z.array(id).max(FORM_MAX_FILES);
    default:
      return z.string().trim().max(450);
  }
}

/**
 * Validates answers for a form: only visible input fields are kept, required ones must be filled
 * (a required checkbox must be ticked), unknown keys are dropped. Issue paths are field keys.
 */
export function formAnswersSchema(form: FormSchema) {
  return z.record(z.string(), z.unknown()).transform((raw, ctx) => {
    const out: FormAnswers = {};
    for (const field of form.fields) {
      // Fields depend only on earlier ones, so `out` already holds what decides visibility.
      if (!isInputField(field) || !isFieldVisible(field, out)) continue;
      const value = field.type === 'checkbox' ? (raw[field.key] ?? false) : raw[field.key];
      const missing = field.type === 'checkbox' ? value !== true : isEmpty(value);
      if (missing && field.required) {
        ctx.addIssue({ code: 'custom', path: [field.key], message: 'Required' });
        continue;
      }
      if (isEmpty(value)) continue;
      const parsed = answerSchema(field).safeParse(value);
      if (parsed.success) out[field.key] = parsed.data;
      else {
        const message = parsed.error.issues[0]?.message ?? 'Invalid';
        ctx.addIssue({ code: 'custom', path: [field.key], message });
      }
    }
    return out;
  });
}

// --- translations ---

/** Per locale: field key → translated label, help and option labels (option value → label). */
export const formLabelsSchema = z.record(
  fieldKey,
  z.object({
    label: z.string().trim().max(500).optional(),
    help: z.string().trim().max(500).optional(),
    options: z.record(z.string(), z.string().trim().max(200)).optional(),
  }),
);
export type FormLabels = z.infer<typeof formLabelsSchema>;

/** The form with labels in another language; anything not translated stays as written. */
export function localizeForm(form: FormSchema, labels: FormLabels | null): FormSchema {
  if (!labels) return form;
  return {
    fields: form.fields.map((field) => {
      const text = labels[field.key];
      if (!text) return field;
      return {
        ...field,
        label: text.label || field.label,
        help: text.help || field.help,
        options: field.options.map((o) => ({ ...o, label: text.options?.[o.value] || o.label })),
      };
    }),
  };
}

export const localeParamsSchema = z.object({
  id: id,
  locale: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
});

export const contentTranslationSchema = z.object({
  locale: z.string(),
  name: z.string(),
  description: z.string().nullable(),
});
export type ContentTranslation = z.infer<typeof contentTranslationSchema>;

export const contentTranslationInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: optionalText(2000),
});
export type ContentTranslationInput = z.input<typeof contentTranslationInputSchema>;

export const itemTranslationSchema = contentTranslationSchema.extend({
  formLabels: formLabelsSchema,
});
export type ItemTranslation = z.infer<typeof itemTranslationSchema>;

export const itemTranslationInputSchema = contentTranslationInputSchema.extend({
  formLabels: formLabelsSchema.default({}),
});
export type ItemTranslationInput = z.input<typeof itemTranslationInputSchema>;

// --- services and items (admin) ---

export const serviceSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  ownerTeamId: z.string().nullable(),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});
export type Service = z.infer<typeof serviceSchema>;

export const serviceInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: optionalText(2000),
  ownerTeamId: optionalId.default(null),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
  isActive: z.boolean().default(true),
});
export type ServiceInput = z.input<typeof serviceInputSchema>;

export const catalogItemSchema = z.object({
  id: z.string(),
  serviceId: z.string().nullable(),
  categoryId: z.string().nullable(),
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string().nullable(),
  ticketType: z.enum(V1_TICKET_TYPES),
  form: formSchemaSchema,
  defaultTeamId: z.string().nullable(),
  /** Approval chain a request must pass before it is worked on (FR-APR-1). */
  approvalChainId: z.string().nullable(),
  /** Budget check (docs/12 §3.2): cost category, default estimate, OFF/WARN/ENFORCE. */
  costCategoryId: z.string().nullable(),
  defaultEstimatedCost: z.string().nullable(),
  budgetCheck: z.enum(BUDGET_CHECK_MODES),
  sortOrder: z.number().int(),
  isActive: z.boolean(),
});
export type CatalogItem = z.infer<typeof catalogItemSchema>;

export const catalogItemInputSchema = z
  .object({
    serviceId: optionalId.default(null),
    categoryId: optionalId.default(null),
    name: z.string().trim().min(1).max(200),
    description: optionalText(2000),
    icon: z
      .string()
      .trim()
      .regex(/^[a-z0-9-]{0,50}$/)
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .default(null),
    ticketType: z.enum(V1_TICKET_TYPES).default('SERVICE_REQUEST'),
    form: formSchemaSchema.default({ fields: [] }),
    /** Team the request goes to. */
    defaultTeamId: optionalId.default(null),
    approvalChainId: optionalId.default(null),
    costCategoryId: optionalId.default(null),
    defaultEstimatedCost: z
      .string()
      .trim()
      .regex(MONEY_PATTERN, 'Use an amount like 1234.50')
      .or(z.literal(''))
      .nullable()
      .default(null)
      .transform((value) => (value ? fromCents(toCents(value)) : null)),
    budgetCheck: z.enum(BUDGET_CHECK_MODES).default('OFF'),
    sortOrder: z.number().int().min(0).max(100_000).default(0),
    isActive: z.boolean().default(true),
  })
  .refine((item) => item.budgetCheck === 'OFF' || item.costCategoryId !== null, {
    error: 'A budget check needs a cost category',
    path: ['costCategoryId'],
  });
export type CatalogItemInput = z.input<typeof catalogItemInputSchema>;

// --- portal ---

export const localeQuerySchema = z.object({
  locale: localeParamsSchema.shape.locale.optional(),
});

export const portalCatalogItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  icon: z.string().nullable(),
});

export const portalCatalogSchema = z.array(
  z.object({
    service: z
      .object({ id: z.string(), name: z.string(), description: z.string().nullable() })
      .nullable(),
    items: z.array(portalCatalogItemSchema),
  }),
);
export type PortalCatalog = z.infer<typeof portalCatalogSchema>;

export const portalCatalogItemDetailSchema = portalCatalogItemSchema.extend({
  form: formSchemaSchema,
});
export type PortalCatalogItemDetail = z.infer<typeof portalCatalogItemDetailSchema>;

export const catalogRequestSchema = z.object({
  answers: z.record(z.string(), z.unknown()).default({}),
});
export type CatalogRequestInput = z.input<typeof catalogRequestSchema>;

export const peopleQuerySchema = z.object({ search: z.string().trim().min(2).max(100) });
export const personSchema = z.object({ id: z.string(), displayName: z.string() });
export type Person = z.infer<typeof personSchema>;

/** Active systems and their roles for a `systems` question (names only). */
export const catalogSystemSchema = z.object({
  id: z.string(),
  name: z.string(),
  roles: z.array(z.object({ id: z.string(), name: z.string() })),
});
export type CatalogSystem = z.infer<typeof catalogSystemSchema>;
