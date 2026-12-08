import {
  businessCalendarSchema,
  slaPolicySchema,
  type SlaClockView,
  type WorkPeriod,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';

export const calendarsQuery = queryOptions({
  queryKey: ['business-calendars'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/business-calendars', z.array(businessCalendarSchema), signal),
});

export const policiesQuery = queryOptions({
  queryKey: ['sla-policies'],
  queryFn: ({ signal }) => apiGet('/api/v1/sla-policies', z.array(slaPolicySchema), signal),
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

export interface SlaChipState {
  tone: 'good' | 'warn' | 'bad' | 'neutral';
  /** `left` / `overdue` carry `minutes`; the others are fixed text. */
  kind: 'left' | 'overdue' | 'paused' | 'met' | 'missed';
  minutes: number;
}

/** Chip for one clock: time left or overdue, paused, met or missed (FR-SLA-4). */
export function clockChip(clock: SlaClockView, now: Date): SlaChipState {
  if (clock.stoppedAt) {
    return {
      tone: clock.breached ? 'bad' : 'good',
      kind: clock.breached ? 'missed' : 'met',
      minutes: 0,
    };
  }
  if (clock.pausedAt) return { tone: 'neutral', kind: 'paused', minutes: 0 };
  const minutes = Math.round((new Date(clock.dueAt).getTime() - now.getTime()) / 60_000);
  if (minutes < 0 || clock.breached) {
    return { tone: 'bad', kind: 'overdue', minutes: Math.max(0, -minutes) };
  }
  return { tone: clock.warned ? 'warn' : 'good', kind: 'left', minutes };
}

/** The clock a list row shows: the running one due first, else the resolution clock. */
export function headlineClock(clocks: readonly SlaClockView[]): SlaClockView | null {
  const running = clocks.filter((c) => !c.stoppedAt).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  return running[0] ?? clocks.find((c) => c.metric === 'RESOLUTION') ?? null;
}

/** `2d 3h`, `3h 15m`, `45m` (wall-clock time). */
export function formatDuration(minutes: number): string {
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}
