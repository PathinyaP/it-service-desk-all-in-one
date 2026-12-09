import {
  fiscalPeriodOf,
  fromCents,
  toCents,
  type Commitment,
  type CommitmentListQuery,
} from '@itdesk/shared';
import { NotFoundError, ConflictError } from '../../core/errors.ts';
import type { EventBus } from '../../core/events/bus.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { ApprovalBudget, BudgetFacts } from '../approvals/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { CommitmentRepository, CommitmentRow } from './commitments-repo.ts';
import type { ExpenseRepository } from './expenses-repo.ts';
import type { BudgetLedger, LineWithCurrent } from './ledger.ts';
import type { BudgetPlanRepository } from './plans-repo.ts';

/**
 * Budget check of catalogue requests and commitments (docs/12 §3.2). At request time the item's
 * cost category and the requester's cost centre find a line of the current year's active plan
 * (the one with most left when several fit); the result is kept on the ticket. Once no approval
 * is left, the estimated cost is committed on that line until RECORDED expenses on the ticket
 * cover it (released) or the request is cancelled.
 */
export class CommitmentService implements ApprovalBudget {
  private readonly repo: CommitmentRepository;
  private readonly plans: BudgetPlanRepository;
  private readonly expenses: ExpenseRepository;
  private readonly ledger: BudgetLedger;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly now: () => Date;

  constructor(options: {
    repo: CommitmentRepository;
    plans: BudgetPlanRepository;
    expenses: ExpenseRepository;
    ledger: BudgetLedger;
    audit: AuditService;
    settings: SettingsService;
    bus: EventBus;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.plans = options.plans;
    this.expenses = options.expenses;
    this.ledger = options.ledger;
    this.audit = options.audit;
    this.settings = options.settings;
    this.now = options.now ?? (() => new Date());
    options.bus.on('ticket.changed', async (event) => {
      if (event.statusCategory?.to !== 'CANCELLED') return;
      for (const c of await this.repo.ofTicket(event.ticketId)) {
        if (await this.repo.close(c.id, 'CANCELLED', this.now(), null)) {
          await this.record(null, 'budget.commitment.cancelled', c.id, { reason: 'ticket' });
        }
      }
    });
  }

  // --- the approval flow ---

  async check(ticketId: string): Promise<BudgetFacts | null> {
    const ticket = await this.repo.ticket(ticketId);
    const item = ticket?.catalogItemId ? await this.repo.item(ticket.catalogItemId) : null;
    if (!ticket || !item || item.budgetCheck === 'OFF' || !item.costCategoryId) return null;
    const cost = ticket.estimatedCost ?? item.defaultEstimatedCost ?? '0.00';
    const department = await this.repo.departmentOf(ticket.onBehalfOfId ?? ticket.requesterId);
    const startMonth = await this.settings.get('budget.fiscalYearStartMonth');
    const { fiscalYear } = fiscalPeriodOf(this.now(), startMonth);
    const lines = department
      ? (await this.ledger.activeLines(fiscalYear)).filter(
          (l) => l.categoryId === item.costCategoryId && l.departmentId === department,
        )
      : [];
    const usage = await this.ledger.usage(lines);
    const left = (l: LineWithCurrent) => usage.get(l.id)?.available ?? 0;
    const line = lines.reduce<LineWithCurrent | null>(
      (best, l) => (best === null || left(l) > left(best) ? l : best),
      null,
    );
    const overBudget = line === null || left(line) < toCents(cost);
    await this.repo.setTicketBudget(ticketId, {
      estimatedCost: cost,
      budgetLineId: line?.id ?? null,
      overBudget,
    });
    return this.facts(ticketId);
  }

  async facts(ticketId: string): Promise<BudgetFacts | null> {
    const ticket = await this.repo.ticket(ticketId);
    if (!ticket || ticket.overBudget === null) return null;
    const item = ticket.catalogItemId ? await this.repo.item(ticket.catalogItemId) : null;
    const line = ticket.budgetLineId ? await this.ledger.line(ticket.budgetLineId) : null;
    const usage = line ? (await this.ledger.usage([line])).get(line.id) : undefined;
    const amount = (cents: number | undefined) => (cents === undefined ? null : fromCents(cents));
    return {
      mode: item?.budgetCheck === 'ENFORCE' ? 'ENFORCE' : 'WARN',
      estimatedCost: ticket.estimatedCost ?? '0.00',
      lineId: line?.id ?? null,
      lineName: line ? ((await this.lineNames([line])).get(line.id) ?? null) : null,
      budget: amount(usage?.current),
      actual: amount(usage?.actual),
      committed: amount(usage?.committed),
      available: amount(usage?.available),
      overBudget: ticket.overBudget,
      lineOwnerId: line?.ownerUserId ?? null,
    };
  }

  async approved(ticketId: string): Promise<void> {
    const ticket = await this.repo.ticket(ticketId);
    if (!ticket?.budgetLineId || !ticket.estimatedCost || toCents(ticket.estimatedCost) <= 0) {
      return; // shortcut: no line, no commitment; the agent links the expense to a line later.
    }
    if ((await this.repo.ofTicket(ticketId)).length > 0) return; // already committed
    const id = await this.repo.create({
      ticketId,
      budgetLineId: ticket.budgetLineId,
      amountBase: ticket.estimatedCost,
    });
    await this.record(null, 'budget.commitment.opened', id, {
      ticketId,
      budgetLineId: ticket.budgetLineId,
      amountBase: ticket.estimatedCost,
    });
  }

  /** An expense was recorded: release the ticket's commitments its expenses now cover. */
  async expenseRecorded(expenseId: string): Promise<void> {
    const expense = await this.expenses.find(expenseId);
    if (!expense?.ticketId || expense.status !== 'RECORDED') return;
    const open = (await this.repo.ofTicket(expense.ticketId)).filter((c) => c.status === 'OPEN');
    if (open.length === 0) return;
    const spent = toCents(
      (await this.repo.recordedByTicket([expense.ticketId])).get(expense.ticketId) ?? '0',
    );
    let left = spent;
    for (const c of open) {
      left -= toCents(c.amountBase);
      if (left < 0) break;
      if (await this.repo.close(c.id, 'RELEASED', this.now(), null, expenseId)) {
        await this.record(null, 'budget.commitment.released', c.id, { expenseId });
      }
    }
  }

  // --- agents ---

  async list(query: CommitmentListQuery): Promise<Commitment[]> {
    return this.views(await this.repo.list(query));
  }

  async release(id: string, actor: AuditActor): Promise<void> {
    await this.close(id, 'RELEASED', actor);
  }

  async cancel(id: string, actor: AuditActor): Promise<void> {
    await this.close(id, 'CANCELLED', actor);
  }

  /**
   * Change the estimated cost of a checked request; its OPEN commitment follows. Approvals
   * already decided are not run again.
   */
  async setEstimate(ticketId: string, estimatedCost: string, actor: AuditActor): Promise<void> {
    const ticket = await this.repo.ticket(ticketId);
    if (!ticket) throw new NotFoundError();
    await this.repo.setTicketBudget(ticketId, { estimatedCost });
    for (const c of await this.repo.ofTicket(ticketId)) {
      if (c.status === 'OPEN') await this.repo.setAmount(c.id, estimatedCost);
    }
    await this.audit.record({
      action: 'budget.estimate.updated',
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Ticket',
      entityId: ticketId,
      details: { from: ticket.estimatedCost, to: estimatedCost },
    });
  }

  private async close(id: string, to: 'RELEASED' | 'CANCELLED', actor: AuditActor): Promise<void> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    if (!(await this.repo.close(id, to, this.now(), actor.id))) {
      throw new ConflictError('commitment_status', 'The commitment is not open');
    }
    await this.record(actor, `budget.commitment.${to.toLowerCase()}`, id, { manual: true });
  }

  private async views(rows: readonly CommitmentRow[]): Promise<Commitment[]> {
    const lines = (
      await Promise.all(
        [...new Set(rows.map((r) => r.budgetLineId))].map((id) => this.ledger.line(id)),
      )
    ).filter((l) => l !== null);
    const [names, tickets, people, spent] = await Promise.all([
      this.lineNames(lines),
      this.expenses.ticketNumbers(rows.map((r) => r.ticketId)),
      this.plans.userNames(rows.map((r) => r.closedById)),
      this.repo.recordedByTicket(rows.map((r) => r.ticketId)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      ticketId: r.ticketId,
      ticketNumber: tickets.get(r.ticketId) ?? null,
      budgetLineId: r.budgetLineId,
      lineName: names.get(r.budgetLineId) ?? '',
      amountBase: r.amountBase,
      outstanding:
        r.status === 'OPEN'
          ? fromCents(Math.max(0, toCents(r.amountBase) - toCents(spent.get(r.ticketId) ?? '0')))
          : '0.00',
      status: r.status,
      createdAt: r.createdAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
      closedBy: r.closedById
        ? { id: r.closedById, displayName: people.get(r.closedById) ?? '' }
        : null,
    }));
  }

  /** "CODE · cost centre · description" per line. */
  private async lineNames(lines: readonly LineWithCurrent[]): Promise<Map<string, string>> {
    const [categories, departments] = await Promise.all([
      this.plans.categories(),
      this.plans.departmentInfo(lines.map((l) => l.departmentId)),
    ]);
    const code = new Map(categories.map((c) => [c.id, c.code]));
    return new Map(
      lines.map((l) => {
        const dept = departments.get(l.departmentId);
        const parts = [code.get(l.categoryId) ?? '', dept?.costCentreCode ?? dept?.name ?? ''];
        if (l.description) parts.push(l.description);
        return [l.id, parts.join(' · ')];
      }),
    );
  }

  private async record(
    actor: AuditActor | null,
    action: string,
    id: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      action,
      actorId: actor?.id ?? null,
      actorIp: actor?.ip ?? null,
      entity: 'Commitment',
      entityId: id,
      details,
    });
  }
}
