import { BaseRepository, notDeleted } from '@itdesk/db';

/** Teams whose tickets count; null = every ticket. */
export type TeamScope = readonly string[] | null;

export interface OpenRow {
  priority: string;
  teamId: string | null;
  createdAt: Date;
  status: { key: string; label: string };
}

export interface ResolvedRow {
  assigneeId: string | null;
  teamId: string | null;
  createdAt: Date;
  firstRespondedAt: Date | null;
  resolvedAt: Date;
}

const OPEN = ['NEW', 'OPEN', 'PENDING'];

/**
 * Read-only dashboard queries (docs/02 §4: `reports` owns them). Aggregation happens in the
 * service so the same code runs on all three databases.
 */
export class ReportRepository extends BaseRepository {
  private where(teams: TeamScope): object {
    return teams === null ? notDeleted : { ...notDeleted, teamId: { in: [...teams] } };
  }

  // shortcut: loads every open ticket's few columns; fine for small/mid desks, move to groupBy if slow.
  open(teams: TeamScope): Promise<OpenRow[]> {
    return this.db.ticket.findMany({
      where: { ...this.where(teams), statusCategory: { in: OPEN } },
      select: {
        priority: true,
        teamId: true,
        createdAt: true,
        status: { select: { key: true, label: true } },
      },
    });
  }

  created(
    teams: TeamScope,
    since: Date,
  ): Promise<{ createdAt: Date; categoryId: string | null }[]> {
    return this.db.ticket.findMany({
      where: { ...this.where(teams), createdAt: { gte: since } },
      select: { createdAt: true, categoryId: true },
    });
  }

  async resolved(teams: TeamScope, since: Date): Promise<ResolvedRow[]> {
    const rows = await this.db.ticket.findMany({
      where: { ...this.where(teams), resolvedAt: { gte: since } },
      select: {
        assigneeId: true,
        teamId: true,
        createdAt: true,
        firstRespondedAt: true,
        resolvedAt: true,
      },
    });
    return rows.flatMap((r) => (r.resolvedAt ? [{ ...r, resolvedAt: r.resolvedAt }] : []));
  }

  /** SLA targets stopped since `since`: all and breached. */
  async slaStopped(teams: TeamScope, since: Date): Promise<{ total: number; breached: number }> {
    const where = { stoppedAt: { gte: since }, ticket: this.where(teams) };
    const [total, breached] = await Promise.all([
      this.db.slaClock.count({ where }),
      this.db.slaClock.count({ where: { ...where, breached: true } }),
    ]);
    return { total, breached };
  }

  /** CSAT ratings answered since `since` for tickets in scope. */
  async ratings(teams: TeamScope, since: Date): Promise<number[]> {
    const answers = await this.db.survey.findMany({
      where: { respondedAt: { gte: since }, rating: { not: null } },
      select: { ticketId: true, rating: true },
    });
    if (teams === null) return answers.flatMap((a) => (a.rating === null ? [] : [a.rating]));
    const inScope = await this.db.ticket.findMany({
      where: { ...this.where(teams), id: { in: answers.map((a) => a.ticketId) } },
      select: { id: true },
    });
    const ids = new Set(inScope.map((t) => t.id));
    return answers.flatMap((a) => (a.rating !== null && ids.has(a.ticketId) ? [a.rating] : []));
  }

  async teamNames(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.team.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async categoryNames(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.category.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async userNames(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }
}
