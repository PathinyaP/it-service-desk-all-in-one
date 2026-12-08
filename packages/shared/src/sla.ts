import { z } from 'zod';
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
