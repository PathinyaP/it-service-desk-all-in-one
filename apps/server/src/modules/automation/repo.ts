import { BaseRepository, notDeleted } from '@itdesk/db';

export interface RuleRow {
  id: string;
  name: string;
  trigger: string;
  /** JSON text: `{ match, groups, cron }` (the schedule lives here; no column of its own). */
  conditions: string;
  /** JSON text: the actions. */
  actions: string;
  isActive: boolean;
  sortOrder: number;
}

export type RuleData = Omit<RuleRow, 'id'>;

export interface RunData {
  ruleId: string;
  trigger: string;
  ticketId: string | null;
  status: 'DONE' | 'FAILED' | 'SKIPPED';
  /** JSON text: one entry per action. */
  log: string;
  startedAt: Date;
  finishedAt: Date;
}

export interface RunRow {
  id: string;
  ruleId: string;
  ruleName: string;
  trigger: string;
  ticketId: string | null;
  ticketNumber: string | null;
  status: string;
  log: string | null;
  startedAt: Date;
  finishedAt: Date | null;
}

/** What conditions are checked against (one ticket, its requester, the comment that fired). */
export interface TicketFactsRow {
  id: string;
  type: string;
  priority: string;
  impact: string;
  urgency: string;
  statusCategory: string;
  source: string;
  teamId: string | null;
  categoryId: string | null;
  serviceId: string | null;
  assigneeId: string | null;
  title: string;
  descriptionHtml: string;
  updatedAt: Date;
  requesterDepartmentId: string | null;
  requesterVip: boolean;
  commentHtml: string | null;
}

const FINAL = ['CLOSED', 'CANCELLED'];

/** Automation rules and their run log; reads tickets, users, teams and categories by id. */
export class AutomationRepository extends BaseRepository {
  rules(): Promise<RuleRow[]> {
    return this.db.automationRule.findMany({
      where: notDeleted,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  activeRules(trigger: string): Promise<RuleRow[]> {
    return this.db.automationRule.findMany({
      where: { trigger, isActive: true, ...notDeleted },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  findRule(id: string): Promise<RuleRow | null> {
    return this.db.automationRule.findFirst({ where: { id, ...notDeleted } });
  }

  async createRule(data: RuleData, createdById: string | null): Promise<string> {
    const id = this.newId();
    await this.db.automationRule.create({ data: { id, ...data, createdById } });
    return id;
  }

  async updateRule(id: string, data: RuleData): Promise<void> {
    await this.db.automationRule.update({ where: { id }, data });
  }

  async deleteRule(id: string, at: Date): Promise<void> {
    await this.db.automationRule.update({ where: { id }, data: { deletedAt: at } });
  }

  async logRun(run: RunData): Promise<void> {
    const { ticketId, ...rest } = run;
    await this.db.automationRun.create({
      data: { id: this.newId(), ...rest, entity: ticketId ? 'Ticket' : null, entityId: ticketId },
    });
  }

  /** Newest first. */
  async runs(ruleId: string | undefined, take: number): Promise<RunRow[]> {
    const rows = await this.db.automationRun.findMany({
      where: ruleId ? { ruleId } : {},
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take,
      include: { rule: { select: { name: true } } },
    });
    const ticketIds = [...new Set(rows.flatMap((r) => (r.entityId ? [r.entityId] : [])))];
    const tickets = await this.db.ticket.findMany({
      where: { id: { in: ticketIds } },
      select: { id: true, number: true },
    });
    const numbers = new Map(tickets.map((t) => [t.id, t.number]));
    return rows.map((r) => ({
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.rule.name,
      trigger: r.trigger,
      ticketId: r.entityId,
      ticketNumber: r.entityId ? (numbers.get(r.entityId) ?? null) : null,
      status: r.status,
      log: r.log,
      startedAt: r.startedAt,
      finishedAt: r.finishedAt,
    }));
  }

  async facts(ticketId: string, commentId: string | null): Promise<TicketFactsRow | null> {
    const row = await this.db.ticket.findFirst({
      where: { id: ticketId, ...notDeleted },
      select: {
        id: true,
        type: true,
        priority: true,
        impact: true,
        urgency: true,
        statusCategory: true,
        source: true,
        teamId: true,
        categoryId: true,
        serviceId: true,
        assigneeId: true,
        title: true,
        descriptionHtml: true,
        updatedAt: true,
        requester: { select: { departmentId: true, isVip: true } },
      },
    });
    if (!row) return null;
    const comment = commentId
      ? await this.db.ticketComment.findFirst({
          where: { id: commentId },
          select: { bodyHtml: true },
        })
      : null;
    const { requester, ...rest } = row;
    return {
      ...rest,
      requesterDepartmentId: requester.departmentId,
      requesterVip: requester.isVip,
      commentHtml: comment?.bodyHtml ?? null,
    };
  }

  /** Open tickets for a scheduled rule, longest untouched first. */
  async openTicketIds(take: number): Promise<string[]> {
    const rows = await this.db.ticket.findMany({
      where: { statusCategory: { notIn: FINAL }, mergedIntoId: null, ...notDeleted },
      orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
      take,
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  // --- reference checks (admin) ---

  async teamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, ...notDeleted } })) > 0;
  }

  async categoryExists(id: string): Promise<boolean> {
    return (await this.db.category.count({ where: { id, ...notDeleted } })) > 0;
  }

  async userNames(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  async userExists(id: string): Promise<boolean> {
    return (await this.db.user.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }
}
