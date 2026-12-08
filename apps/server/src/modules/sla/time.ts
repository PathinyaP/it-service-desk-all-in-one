import { WEEKDAYS, type WorkingHours } from '@itdesk/shared';

/**
 * Business-time math (docs/04-workflows.md §4). Pure: no clock, no database.
 * Working periods are local wall-clock times in the calendar's time zone; on a DST change day a
 * period is as long as real time says (a 08:00–17:00 day that loses an hour counts 8 h).
 */
export interface CalendarSpec {
  timeZone: string;
  workingHours: WorkingHours;
  /** Local dates `YYYY-MM-DD` with no work. */
  holidays: ReadonlySet<string>;
}

const MINUTE = 60_000;
/** A calendar with no working time at all would loop forever; ten years is the cut-off. */
const MAX_DAYS = 3660;

/** Working intervals `[startMs, endMs]` on one local date, in order. */
function intervalsOn(date: Temporal.PlainDate, cal: CalendarSpec): [number, number][] {
  if (cal.holidays.has(date.toString())) return [];
  const day = WEEKDAYS[date.dayOfWeek - 1] ?? 'mon'; // dayOfWeek is 1–7
  return cal.workingHours[day].map(({ start, end }) => [
    epochAt(date, start, cal),
    epochAt(date, end, cal),
  ]);
}

function epochAt(date: Temporal.PlainDate, hhmm: string, cal: CalendarSpec): number {
  const day = hhmm === '24:00' ? date.add({ days: 1 }) : date;
  const time = hhmm === '24:00' ? '00:00' : hhmm;
  return day.toZonedDateTime({ timeZone: cal.timeZone, plainTime: Temporal.PlainTime.from(time) })
    .epochMilliseconds;
}

function localDate(at: Date, cal: CalendarSpec): Temporal.PlainDate {
  return Temporal.Instant.fromEpochMilliseconds(at.getTime())
    .toZonedDateTimeISO(cal.timeZone)
    .toPlainDate();
}

/** The moment `minutes` business minutes after `start` (e.g. an SLA due time). */
export function addBusinessMinutes(start: Date, minutes: number, cal: CalendarSpec): Date {
  let remaining = Math.max(0, minutes) * MINUTE;
  const from = start.getTime();
  let date = localDate(start, cal);
  for (let i = 0; i < MAX_DAYS; i += 1) {
    for (const [s, e] of intervalsOn(date, cal)) {
      const begin = Math.max(s, from);
      if (begin >= e) continue;
      // Zero minutes in non-working time lands on the next working moment.
      if (begin + remaining <= e) return new Date(begin + remaining);
      remaining -= e - begin;
    }
    date = date.add({ days: 1 });
  }
  throw new Error('Calendar has no working time');
}

/** Business minutes between two moments (0 if `to` is not after `from`). */
export function businessMinutesBetween(from: Date, to: Date, cal: CalendarSpec): number {
  const a = from.getTime();
  const b = to.getTime();
  if (b <= a) return 0;
  let total = 0;
  let date = localDate(from, cal);
  const last = localDate(to, cal);
  for (let i = 0; i < MAX_DAYS && Temporal.PlainDate.compare(date, last) <= 0; i += 1) {
    for (const [s, e] of intervalsOn(date, cal)) {
      total += Math.max(0, Math.min(e, b) - Math.max(s, a));
    }
    date = date.add({ days: 1 });
  }
  return Math.floor(total / MINUTE);
}
