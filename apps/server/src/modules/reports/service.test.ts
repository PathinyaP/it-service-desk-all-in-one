import { describe, expect, it } from 'vitest';
import { ageBucket, dayKey, performanceRows } from './service.ts';

const at = (iso: string) => new Date(iso);

describe('report helpers', () => {
  it('buckets open tickets by age', () => {
    const h = 3_600_000;
    expect([23, 24, 71, 72, 167, 168, 719, 720].map((x) => ageBucket(x * h))).toEqual([
      '1d',
      '3d',
      '3d',
      '7d',
      '7d',
      '30d',
      '30d',
      'older',
    ]);
  });

  it('uses the org time zone for the day', () => {
    expect(dayKey(at('2026-12-09T18:30:00Z'), 'Asia/Bangkok')).toBe('2026-12-10');
    expect(dayKey(at('2026-12-09T18:30:00Z'), 'UTC')).toBe('2026-12-09');
  });

  it('groups resolved tickets with average minutes', () => {
    const rows = performanceRows(
      [
        {
          assigneeId: 'a',
          teamId: 't',
          createdAt: at('2026-01-01T00:00:00Z'),
          firstRespondedAt: at('2026-01-01T00:10:00Z'),
          resolvedAt: at('2026-01-01T02:00:00Z'),
        },
        {
          assigneeId: 'a',
          teamId: 't',
          createdAt: at('2026-01-01T00:00:00Z'),
          firstRespondedAt: null,
          resolvedAt: at('2026-01-01T04:00:00Z'),
        },
        {
          assigneeId: null,
          teamId: 't',
          createdAt: at('2026-01-01T00:00:00Z'),
          firstRespondedAt: at('2026-01-01T00:30:00Z'),
          resolvedAt: at('2026-01-01T01:00:00Z'),
        },
      ],
      'agent',
    );
    expect(rows).toEqual([
      { id: 'a', resolved: 2, avgFirstResponseMinutes: 10, avgResolutionMinutes: 180 },
      { id: '', resolved: 1, avgFirstResponseMinutes: 30, avgResolutionMinutes: 60 },
    ]);
  });
});
