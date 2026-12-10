import { dashboardSchema, performanceRowSchema } from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet } from './api.ts';
import { t } from './i18n.ts';
import { queryString } from './kb.ts';

// Agent → Dashboard (FR-RPT-1/2).

export const dashboardQuery = (days: number) =>
  queryOptions({
    queryKey: ['dashboard', days],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/dashboard?${queryString({ days })}`, dashboardSchema, signal),
  });

export const performanceQuery = (groupBy: 'agent' | 'team', days: number) =>
  queryOptions({
    queryKey: ['performance', groupBy, days],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/reports/performance?${queryString({ groupBy, days })}`,
        z.array(performanceRowSchema),
        signal,
      ),
  });

/** Minutes as "2 d 3 h", "3 h 20 m" or "45 m"; empty for null. */
export function duration(minutes: number | null): string {
  if (minutes === null) return '';
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d > 0) return t('common:dashboard.daysHours', { d, h });
  if (h > 0) return t('common:dashboard.hoursMinutes', { h, m });
  return t('common:dashboard.minutes', { m });
}
