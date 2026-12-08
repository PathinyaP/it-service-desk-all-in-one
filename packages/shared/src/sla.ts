import { z } from 'zod';
import { PRIORITY, SLA_METRIC, TICKET_TYPES } from './constants.ts';
import { timeZoneSchema } from './org.ts';

/**
 * Business calendars and holidays (FR-SLA-1, docs/04-workflows.md §4).
 * Admin needs `settings.sla.write`.
 */

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Weekday = (typeof WEEKDAYS)[number];

const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, 'Use HH:MM');

/** One working period inside a day, e.g. 08:30–12:00. `24:00` ends at midnight. */
export const workPeriodSchema = z
  .object({ start: clock, end: clock })
  .refine((p) => p.start < p.end, { error: 'End must be after start' });
export type WorkPeriod = z.infer<typeof workPeriodSchema>;

const dayPeriods = z
  .array(workPeriodSchema)
  .max(6)
  .refine(
    (periods) => {
      const sorted = [...periods].sort((a, b) => a.start.localeCompare(b.start));
      return sorted.every((p, i) => (sorted[i - 1]?.end ?? '') <= p.start);
    },
    { error: 'Periods overlap' },
  )
  .transform((periods) => [...periods].sort((a, b) => a.start.localeCompare(b.start)));

/** Weekday → working periods (empty = closed). */
export const workingHoursSchema = z.object({
  mon: dayPeriods,
  tue: dayPeriods,
  wed: dayPeriods,
  thu: dayPeriods,
  fri: dayPeriods,
  sat: dayPeriods,
  sun: dayPeriods,
});
export type WorkingHours = z.infer<typeof workingHoursSchema>;

/** Calendar date `YYYY-MM-DD` (a local date in the calendar's time zone). */
export const isoDateSchema = z.iso.date();

export const holidaySchema = z.object({
  id: z.string(),
  date: isoDateSchema,
  name: z.string(),
});
export type Holiday = z.infer<typeof holidaySchema>;

export const businessCalendarSchema = z.object({
  id: z.string(),
  name: z.string(),
  timeZone: z.string(),
  workingHours: workingHoursSchema,
  isDefault: z.boolean(),
  /** Date order. */
  holidays: z.array(holidaySchema),
});
export type BusinessCalendar = z.infer<typeof businessCalendarSchema>;

export const calendarInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  timeZone: timeZoneSchema,
  workingHours: workingHoursSchema.refine(
    (hours) => Object.values(hours).some((day) => day.length > 0),
    { error: 'Open at least one day' },
  ),
  /** The calendar new SLA policies and locations without their own use. */
  isDefault: z.boolean().default(false),
});
export type CalendarInput = z.input<typeof calendarInputSchema>;

export const holidayInputSchema = z.object({
  date: isoDateSchema,
  name: z.string().trim().min(1).max(200),
});
export type HolidayInput = z.input<typeof holidayInputSchema>;

export const holidayParamsSchema = z.object({
  id: z.string().min(1).max(64),
  holidayId: z.string().min(1).max(64),
});

// --- policies (FR-SLA-2, FR-SLA-3) ---

const ids = z.array(z.string().min(1).max(64)).max(200).default([]);

/** Empty lists match everything; a ticket matches when every non-empty list contains its value. */
export const slaConditionsSchema = z.object({
  types: z.array(z.enum(TICKET_TYPES)).max(10).default([]),
  priorities: z.array(z.enum(PRIORITY)).max(10).default([]),
  categoryIds: ids,
  serviceIds: ids,
  locationIds: ids,
  /** Only tickets whose requester is a VIP. */
  vipOnly: z.boolean().default(false),
});
export type SlaConditions = z.infer<typeof slaConditionsSchema>;

/** What happens when a clock reaches its warning point or its due time. */
export const slaActionsSchema = z.object({
  /** One step up (P4 → P3 …); P1 stays. */
  raisePriority: z.boolean().default(false),
  /** Move the ticket to this team (and clear the assignee). */
  reassignTeamId: z.string().min(1).max(64).nullable().default(null),
});
export type SlaActions = z.infer<typeof slaActionsSchema>;

export const slaEscalationsSchema = z.object({
  warning: slaActionsSchema.default({ raisePriority: false, reassignTeamId: null }),
  breach: slaActionsSchema.default({ raisePriority: false, reassignTeamId: null }),
});
export type SlaEscalations = z.infer<typeof slaEscalationsSchema>;

export const slaTargetSchema = z.object({
  priority: z.enum(PRIORITY),
  metric: z.enum(SLA_METRIC),
  /** Business minutes on the policy's calendar. */
  targetMinutes: z.number().int().min(1).max(525_600),
  /** Warn when this share of the target has passed. */
  warnPercent: z.number().int().min(1).max(99).default(75),
});
export type SlaTarget = z.infer<typeof slaTargetSchema>;

export const slaPolicyInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  calendarId: z.string().min(1).max(64),
  isActive: z.boolean().default(true),
  conditions: slaConditionsSchema,
  /** One per priority × metric; a priority without a target gets no clock for that metric. */
  targets: z
    .array(slaTargetSchema)
    .max(PRIORITY.length * SLA_METRIC.length)
    .refine(
      (targets) => new Set(targets.map((t) => `${t.priority}:${t.metric}`)).size === targets.length,
      { error: 'One target per priority and metric' },
    ),
  escalations: slaEscalationsSchema.default({
    warning: { raisePriority: false, reassignTeamId: null },
    breach: { raisePriority: false, reassignTeamId: null },
  }),
});
export type SlaPolicyInput = z.input<typeof slaPolicyInputSchema>;

export const slaPolicySchema = z.object({
  id: z.string(),
  name: z.string(),
  /** First matching active policy wins. */
  sortOrder: z.number().int(),
  calendarId: z.string(),
  isActive: z.boolean(),
  conditions: slaConditionsSchema,
  targets: z.array(slaTargetSchema),
  escalations: slaEscalationsSchema,
});
export type SlaPolicy = z.infer<typeof slaPolicySchema>;

export const slaPolicyOrderSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(200),
});

// --- clocks on tickets (FR-SLA-4) ---

export const slaClockViewSchema = z.object({
  metric: z.enum(SLA_METRIC),
  dueAt: z.iso.datetime(),
  /** Met or stopped (resolved, cancelled). */
  stoppedAt: z.iso.datetime().nullable(),
  /** Paused while the ticket waits (PENDING). */
  pausedAt: z.iso.datetime().nullable(),
  warned: z.boolean(),
  breached: z.boolean(),
});
export type SlaClockView = z.infer<typeof slaClockViewSchema>;
