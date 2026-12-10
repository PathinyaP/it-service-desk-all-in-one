import type { AutomationCondition, AutomationConditions, AutomationField } from '@itdesk/shared';

/** What conditions look at: one value per field (`text` is lower-case plain text). */
export type Facts = Readonly<Record<AutomationField, string | number | boolean | null>>;

/** Groups combine by `match`, conditions in a group by the group's `match`; no groups = always. */
export function conditionsMatch(conditions: AutomationConditions, facts: Facts): boolean {
  if (conditions.groups.length === 0) return true;
  const group = (g: AutomationConditions['groups'][number]) =>
    g.match === 'ALL'
      ? g.conditions.every((c) => test(c, facts))
      : g.conditions.some((c) => test(c, facts));
  return conditions.match === 'ALL'
    ? conditions.groups.every(group)
    : conditions.groups.some(group);
}

function test(c: AutomationCondition, facts: Facts): boolean {
  const value = facts[c.field];
  const want = c.value;
  switch (c.op) {
    case 'equals':
      return value === want;
    case 'notEquals':
      return value !== want;
    case 'in':
      return Array.isArray(want) && want.includes(value as string);
    case 'notIn':
      return Array.isArray(want) && !want.includes(value as string);
    case 'contains':
    case 'notContains': {
      if (typeof value !== 'string' || typeof want !== 'string') return false;
      const found = value.includes(want.trim().toLowerCase());
      return c.op === 'contains' ? found : !found;
    }
    case 'gte':
      return typeof value === 'number' && typeof want === 'number' && value >= want;
    case 'lte':
      return typeof value === 'number' && typeof want === 'number' && value <= want;
  }
}

/** Wall-clock parts of a moment in a time zone; `weekday` 0 = Sunday. */
export interface ZonedParts {
  minute: number;
  hour: number;
  day: number;
  month: number;
  weekday: number;
}

export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const z = Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(timeZone);
  return { minute: z.minute, hour: z.hour, day: z.day, month: z.month, weekday: z.dayOfWeek % 7 };
}

/**
 * Does a parsed cron (`parseCron` in packages/shared) match this minute? As in classic cron, when
 * both day of month and weekday are restricted, either one matching is enough.
 */
export function cronMatches(cron: readonly (readonly number[])[], at: ZonedParts): boolean {
  const [minutes = [], hours = [], days = [], months = [], weekdays = []] = cron;
  if (!minutes.includes(at.minute) || !hours.includes(at.hour) || !months.includes(at.month)) {
    return false;
  }
  const dayRestricted = days.length < 31;
  const weekdayRestricted = weekdays.length < 7;
  if (dayRestricted && weekdayRestricted) {
    return days.includes(at.day) || weekdays.includes(at.weekday);
  }
  return days.includes(at.day) && weekdays.includes(at.weekday);
}
