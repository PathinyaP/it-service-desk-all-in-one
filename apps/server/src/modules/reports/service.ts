import {
  AGE_BUCKETS,
  PRIORITY,
  type AgeBucket,
  type Dashboard,
  type dashboardQuerySchema,
  type PerformanceRow,
  type performanceQuerySchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { ForbiddenError, NotFoundError } from '../../core/errors.ts';
import type { Principal } from '../rbac/principal.ts';
import type { ReportRepository, ResolvedRow, TeamScope } from './repo.ts';

const DAY = 86_400_000;
const MINUTE = 60_000;

/** Age bucket of an open ticket created `ageMs` ago. */
export function ageBucket(ageMs: number): AgeBucket {
  const days = ageMs / DAY;
  if (days < 1) return '1d';
  if (days < 3) return '3d';
  if (days < 7) return '7d';
  if (days < 30) return '30d';
  return 'older';
}

/** Calendar day (YYYY-MM-DD) of `date` in `timeZone`. */
export function dayKey(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

const average = (values: readonly number[]): number | null =>
  values.length === 0 ? null : Math.round(values.reduce((a, b) => a + b, 0) / values.length);

/** Resolved tickets grouped by assignee or team: count and wall-clock averages in minutes. */
export function performanceRows(
  rows: readonly ResolvedRow[],
  groupBy: 'agent' | 'team',
): Omit<PerformanceRow, 'name'>[] {
  const groups = new Map<string, ResolvedRow[]>();
  for (const r of rows) {
    const key = (groupBy === 'agent' ? r.assigneeId : r.teamId) ?? '';
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([id, list]) => ({
    id,
    resolved: list.length,
    avgFirstResponseMinutes: average(
      list.flatMap((r) =>
        r.firstRespondedAt ? [(r.firstRespondedAt.getTime() - r.createdAt.getTime()) / MINUTE] : [],
      ),
    ),
    avgResolutionMinutes: average(
      list.map((r) => (r.resolvedAt.getTime() - r.createdAt.getTime()) / MINUTE),
    ),
  }));
}

const tally = (keys: readonly string[]): Map<string, number> => {
  const map = new Map<string, number>();
  for (const k of keys) map.set(k, (map.get(k) ?? 0) + 1);
  return map;
};

/**
 * Dashboard (FR-RPT-1) and agent/team performance (FR-RPT-2). `report.read.all` sees the whole
 * desk, `report.read.team` the tickets of the user's teams.
 */
export class ReportService {
  private readonly repo: ReportRepository;
  private readonly timeZone: () => Promise<string>;
  private readonly budgetUsed: () => Promise<Dashboard['budget']>;
  private readonly now: () => Date;

  constructor(options: {
    repo: ReportRepository;
    timeZone: () => Promise<string>;
    /** Fiscal year and % of the active budget used (actual + committed). */
    budgetUsed: () => Promise<Dashboard['budget']>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.timeZone = options.timeZone;
    this.budgetUsed = options.budgetUsed;
    this.now = options.now ?? (() => new Date());
  }

  async dashboard(
    query: z.infer<typeof dashboardQuerySchema>,
    principal: Principal,
  ): Promise<Dashboard> {
    const teams = this.teams(principal, query.teamId);
    const now = this.now();
    const since = new Date(now.getTime() - query.days * DAY);
    const [open, created, resolved, sla, ratings, timeZone] = await Promise.all([
      this.repo.open(teams),
      this.repo.created(teams, since),
      this.repo.resolved(teams, since),
      this.repo.slaStopped(teams, since),
      this.repo.ratings(teams, since),
      this.timeZone(),
    ]);
    const showBudget = principal.hasAny(['budget.read', 'budget.manage', 'budget.approve']);

    const statusCount = new Map<string, { label: string; count: number }>();
    for (const t of open) {
      const entry = statusCount.get(t.status.key) ?? { label: t.status.label, count: 0 };
      statusCount.set(t.status.key, { ...entry, count: entry.count + 1 });
    }
    const priority = tally(open.map((t) => t.priority));
    const team = tally(open.map((t) => t.teamId ?? ''));
    const age = tally(open.map((t) => ageBucket(now.getTime() - t.createdAt.getTime())));
    const category = tally(created.flatMap((t) => (t.categoryId ? [t.categoryId] : [])));
    const topCategories = [...category].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const [teamNames, categoryNames, budget] = await Promise.all([
      this.repo.teamNames([...team.keys()].filter(Boolean)),
      this.repo.categoryNames(topCategories.map(([id]) => id)),
      showBudget ? this.budgetUsed() : Promise.resolve(null),
    ]);

    const days = Array.from({ length: query.days }, (_, i) =>
      dayKey(new Date(now.getTime() - (query.days - 1 - i) * DAY), timeZone),
    );
    const createdPerDay = tally(created.map((t) => dayKey(t.createdAt, timeZone)));
    const resolvedPerDay = tally(resolved.map((t) => dayKey(t.resolvedAt, timeZone)));
    const met = sla.total - sla.breached;

    return {
      days: query.days,
      open: {
        total: open.length,
        byStatus: [...statusCount].map(([key, v]) => ({ key, ...v })),
        byPriority: [...PRIORITY].reverse().map((key) => ({ key, count: priority.get(key) ?? 0 })),
        byTeam: [...team]
          .map(([key, count]) => ({ key, label: teamNames.get(key) ?? '', count }))
          .sort((a, b) => b.count - a.count),
        byAge: AGE_BUCKETS.map((key) => ({ key, count: age.get(key) ?? 0 })),
      },
      createdVsResolved: days.map((date) => ({
        date,
        created: createdPerDay.get(date) ?? 0,
        resolved: resolvedPerDay.get(date) ?? 0,
      })),
      sla: {
        met,
        total: sla.total,
        percent: sla.total === 0 ? null : Math.round((met * 1000) / sla.total) / 10,
      },
      csat: {
        responses: ratings.length,
        average:
          ratings.length === 0
            ? null
            : Math.round((ratings.reduce((a, b) => a + b, 0) * 10) / ratings.length) / 10,
      },
      topCategories: topCategories.map(([key, count]) => ({
        key,
        label: categoryNames.get(key) ?? '',
        count,
      })),
      budget,
    };
  }

  async performance(
    query: z.infer<typeof performanceQuerySchema>,
    principal: Principal,
  ): Promise<PerformanceRow[]> {
    if (query.format !== 'json' && !principal.has('report.export')) throw new ForbiddenError();
    const teams = this.teams(principal, query.teamId);
    const since = new Date(this.now().getTime() - query.days * DAY);
    const rows = performanceRows(await this.repo.resolved(teams, since), query.groupBy);
    const ids = rows.map((r) => r.id).filter(Boolean);
    const names =
      query.groupBy === 'agent' ? await this.repo.userNames(ids) : await this.repo.teamNames(ids);
    return rows
      .map((r) => ({ ...r, name: names.get(r.id) ?? '' }))
      .sort((a, b) => b.resolved - a.resolved || a.name.localeCompare(b.name));
  }

  /** Header + rows for the CSV/XLSX download. */
  performanceTable(rows: readonly PerformanceRow[]): string[][] {
    const text = (n: number | null) => (n === null ? '' : String(n));
    return [
      ['name', 'resolved', 'avgFirstResponseMinutes', 'avgResolutionMinutes'],
      ...rows.map((r) => [
        r.name,
        String(r.resolved),
        text(r.avgFirstResponseMinutes),
        text(r.avgResolutionMinutes),
      ]),
    ];
  }

  /** Teams the report may cover; a team outside the user's scope answers 404. */
  private teams(principal: Principal, teamId: string | undefined): TeamScope {
    const scope = principal.scope('report.read');
    if (scope === 'all') return teamId ? [teamId] : null;
    if (scope !== 'team') throw new ForbiddenError();
    if (!teamId) return principal.teamIds;
    if (!principal.teamIds.includes(teamId)) throw new NotFoundError();
    return [teamId];
  }
}
