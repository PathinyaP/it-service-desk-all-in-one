import { z } from 'zod';
import {
  IMPACT,
  PRIORITY,
  SOURCES,
  STATUS_CATEGORIES,
  TICKET_TYPES,
  URGENCY,
} from './constants.ts';

/**
 * Automation rules (docs/04-workflows.md §7, FR-ADM-8): when a trigger fires and the conditions
 * match, run up to 10 actions on the ticket. Every run is logged (`AutomationRun`).
 */
export const AUTOMATION_TRIGGERS = [
  'ticket.created',
  'ticket.updated',
  'comment.added',
  'sla.warning',
  'sla.breached',
  /** Cron in the organisation's time zone; runs over open tickets that match. */
  'schedule',
] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

/** Values a choice field can take; `in` lists are checked against them. */
const CHOICES = {
  type: TICKET_TYPES,
  priority: PRIORITY,
  impact: IMPACT,
  urgency: URGENCY,
  statusCategory: STATUS_CATEGORIES,
  source: SOURCES,
} as const;
const REFS = ['teamId', 'categoryId', 'serviceId', 'assigneeId', 'requesterDepartmentId'] as const;

export const AUTOMATION_FIELDS = [
  ...(Object.keys(CHOICES) as (keyof typeof CHOICES)[]),
  ...REFS,
  'requesterVip',
  /** Title, description and (on `comment.added`) the comment, as plain text. */
  'text',
  /** Hour 0–23 now, in the organisation's time zone. */
  'hourOfDay',
  /** Whole hours since the ticket last changed (for scheduled rules). */
  'idleHours',
] as const;
export type AutomationField = (typeof AUTOMATION_FIELDS)[number];

export const AUTOMATION_OPERATORS = [
  'equals',
  'notEquals',
  'in',
  'notIn',
  'contains',
  'notContains',
  'gte',
  'lte',
] as const;
export type AutomationOperator = (typeof AUTOMATION_OPERATORS)[number];

type FieldKind = 'choice' | 'ref' | 'flag' | 'text' | 'number';
export function automationFieldKind(field: AutomationField): FieldKind {
  if (field in CHOICES) return 'choice';
  if ((REFS as readonly string[]).includes(field)) return 'ref';
  if (field === 'requesterVip') return 'flag';
  if (field === 'text') return 'text';
  return 'number';
}

/** Operators per field kind; the first is the form's default. */
export const AUTOMATION_KIND_OPERATORS: Readonly<Record<FieldKind, readonly AutomationOperator[]>> =
  {
    choice: ['equals', 'notEquals', 'in', 'notIn'],
    ref: ['equals', 'notEquals', 'in', 'notIn'],
    flag: ['equals'],
    text: ['contains', 'notContains'],
    number: ['gte', 'lte'],
  };

/** Allowed values of a choice field (form selects). */
export function automationChoices(field: AutomationField): readonly string[] {
  return field in CHOICES ? CHOICES[field as keyof typeof CHOICES] : [];
}

/** Why a condition's value does not fit its field and operator, or null. */
function valueProblem(
  c: { field: AutomationField; op: AutomationOperator; value: unknown },
  kind: FieldKind,
): string | null {
  const { value } = c;
  if (kind === 'choice' || kind === 'ref') {
    const list = c.op === 'in' || c.op === 'notIn';
    if (list !== Array.isArray(value)) return list ? 'A list is needed' : 'One value is needed';
    const values: unknown[] = Array.isArray(value) ? value : [value];
    if (kind === 'ref') {
      return values.every((v) => v === null || typeof v === 'string') ? null : 'An id is needed';
    }
    const choices = automationChoices(c.field);
    return values.every((v) => typeof v === 'string' && choices.includes(v))
      ? null
      : 'Unknown value';
  }
  if (kind === 'flag') return typeof value === 'boolean' ? null : 'true or false';
  if (kind === 'text') {
    return typeof value === 'string' && value.trim() !== '' ? null : 'A word is needed';
  }
  if (typeof value !== 'number') return 'A number is needed';
  return c.field === 'hourOfDay' && value > 23 ? '0 to 23' : null;
}

export const automationConditionSchema = z
  .object({
    field: z.enum(AUTOMATION_FIELDS),
    op: z.enum(AUTOMATION_OPERATORS),
    /** `null` with equals/notEquals on a reference = "not set" (e.g. unassigned). */
    value: z.union([
      z.string().max(500),
      z.number().int().min(0).max(100_000),
      z.boolean(),
      z.null(),
      z.array(z.string().max(64)).min(1).max(50),
    ]),
  })
  .superRefine((c, ctx) => {
    const kind = automationFieldKind(c.field);
    if (!AUTOMATION_KIND_OPERATORS[kind].includes(c.op)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Operator not allowed for this field',
        path: ['op'],
      });
      return;
    }
    const problem = valueProblem(c, kind);
    if (problem) ctx.addIssue({ code: 'custom', message: problem, path: ['value'] });
  });
export type AutomationCondition = z.infer<typeof automationConditionSchema>;

const MATCH = ['ALL', 'ANY'] as const;

/** Groups combined by `match`; each group combines its conditions by its own `match`. */
export const automationConditionsSchema = z.object({
  match: z.enum(MATCH).default('ALL'),
  groups: z
    .array(
      z.object({
        match: z.enum(MATCH).default('ALL'),
        conditions: z.array(automationConditionSchema).min(1).max(20),
      }),
    )
    .max(10)
    .default([]),
});
export type AutomationConditions = z.infer<typeof automationConditionsSchema>;

export const AUTOMATION_NOTIFY_RECIPIENTS = [
  'REQUESTER',
  'ASSIGNEE',
  'TEAM',
  'TEAM_LEAD',
  'WATCHERS',
  'USER',
] as const;

const id = z.string().min(1).max(64);
export const automationActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setTeam'), teamId: id }),
  z.object({ type: z.literal('setAssignee'), userId: id }),
  z.object({ type: z.literal('setCategory'), categoryId: id }),
  z.object({ type: z.literal('setPriority'), priority: z.enum(PRIORITY) }),
  z.object({ type: z.literal('addTag'), tag: z.string().trim().min(1).max(50) }),
  z.object({ type: z.literal('addWatcher'), userId: id }),
  z.object({ type: z.literal('addNote'), bodyHtml: z.string().trim().min(1).max(20_000) }),
  z
    .object({
      type: z.literal('notify'),
      recipient: z.enum(AUTOMATION_NOTIFY_RECIPIENTS),
      /** Only for `USER`. */
      userId: id.nullable().default(null),
      channel: z.enum(['IN_APP', 'EMAIL']),
    })
    .refine((a) => (a.recipient === 'USER') === (a.userId !== null), {
      error: 'A user is needed exactly when the recipient is USER',
      path: ['userId'],
    }),
]);
export type AutomationAction = z.infer<typeof automationActionSchema>;
export type AutomationActionType = AutomationAction['type'];
export const AUTOMATION_ACTION_TYPES = [
  'setTeam',
  'setAssignee',
  'setCategory',
  'setPriority',
  'addTag',
  'addWatcher',
  'addNote',
  'notify',
] as const satisfies readonly AutomationActionType[];

/** Five-field cron `min hour day month weekday` (weekday 0–6, Sunday 0 or 7): `*`, lists, ranges, steps. */
export function parseCron(expr: string): number[][] | null {
  const parts = expr.trim().split(/\s+/);
  const bounds = [
    [0, 59],
    [0, 23],
    [1, 31],
    [1, 12],
    [0, 7],
  ] as const;
  if (parts.length !== 5) return null;
  const fields: number[][] = [];
  for (const [i, part] of parts.entries()) {
    const [min, max] = bounds[i] ?? [0, 0];
    const values = new Set<number>();
    for (const item of part.split(',')) {
      const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(item);
      if (!m) return null;
      const from = m[1] === '*' ? min : Number(m[2]);
      const to = m[1] === '*' ? max : m[3] !== undefined ? Number(m[3]) : m[4] ? max : from;
      const step = m[4] ? Number(m[4]) : 1;
      if (from < min || to > max || from > to || step < 1) return null;
      for (let v = from; v <= to; v += step) values.add(i === 4 && v === 7 ? 0 : v);
    }
    fields.push([...values].sort((a, b) => a - b));
  }
  return fields;
}

export const automationRuleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    trigger: z.enum(AUTOMATION_TRIGGERS),
    /** Only for `schedule`. */
    cron: z
      .string()
      .trim()
      .max(100)
      .transform((v) => (v === '' ? null : v))
      .nullable()
      .default(null),
    conditions: automationConditionsSchema,
    actions: z.array(automationActionSchema).min(1).max(10),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(100_000).default(0),
  })
  .superRefine((rule, ctx) => {
    if ((rule.trigger === 'schedule') !== (rule.cron !== null)) {
      ctx.addIssue({
        code: 'custom',
        message: 'A schedule is needed exactly when the trigger is schedule',
        path: ['cron'],
      });
    } else if (rule.cron !== null && !parseCron(rule.cron)) {
      ctx.addIssue({ code: 'custom', message: 'Not a valid cron expression', path: ['cron'] });
    }
  });
export type AutomationRuleInput = z.input<typeof automationRuleInputSchema>;

export const automationRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  cron: z.string().nullable(),
  conditions: automationConditionsSchema,
  actions: z.array(automationActionSchema),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
  /** Display names of the users the actions name (for the form). */
  userNames: z.record(z.string(), z.string()),
});
export type AutomationRule = z.infer<typeof automationRuleSchema>;

export const AUTOMATION_RUN_STATUSES = ['DONE', 'FAILED', 'SKIPPED'] as const;

export const automationRunSchema = z.object({
  id: z.string(),
  ruleId: z.string(),
  ruleName: z.string(),
  trigger: z.string(),
  ticketId: z.string().nullable(),
  ticketNumber: z.string().nullable(),
  status: z.enum(AUTOMATION_RUN_STATUSES),
  /** One line per action, or why the run was skipped. */
  log: z.array(z.object({ action: z.string(), ok: z.boolean(), error: z.string().optional() })),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
});
export type AutomationRun = z.infer<typeof automationRunSchema>;

export const automationRunQuerySchema = z.object({
  ruleId: z.string().max(64).optional(),
});
