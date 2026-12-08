import { businessCalendarSchema, type WorkPeriod } from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

export const calendarsQuery = queryOptions({
  queryKey: ['business-calendars'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/business-calendars', z.array(businessCalendarSchema), signal),
});

/** `08:30-12:00, 13:00-17:30` (empty = closed). */
export function formatDayHours(periods: readonly WorkPeriod[]): string {
  return periods.map((p) => `${p.start}-${p.end}`).join(', ');
}

/** Inverse of `formatDayHours`; `null` when a part is not `HH:MM-HH:MM`. The server checks the rest. */
export function parseDayHours(text: string): WorkPeriod[] | null {
  const parts = text
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');
  const periods: WorkPeriod[] = [];
  for (const part of parts) {
    const [, start, end] = /^(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2})$/.exec(part) ?? [];
    if (!start || !end) return null;
    periods.push({ start: start.padStart(5, '0'), end: end.padStart(5, '0') });
  }
  return periods;
}
