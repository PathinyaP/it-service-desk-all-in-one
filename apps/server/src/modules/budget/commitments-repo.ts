import { BaseRepository, notDeleted } from '@itdesk/db';
import type { CommitmentListQuery, CommitmentStatus } from '@itdesk/shared';

type Money = { toFixed: (digits: number) => string };
const text = (value: Money): string => value.toFixed(2);

export interface CommitmentRow {
  id: string;
  ticketId: string;
  budgetLineId: string;
  amountBase: string;
  status: CommitmentStatus;
  createdAt: Date;
  closedAt: Date | null;
  closedById: string | null;
}

/** What the budget check keeps on a catalogue request. */
export interface TicketBudget {
  id: string;
  requesterId: string;
  onBehalfOfId: string | null;
  catalogItemId: string | null;
  estimatedCost: string | null;
  budgetLineId: string | null;
  /** Null: no budget check ran. */
  overBudget: boolean | null;
}

const fields = {
  id: true,
  ticketId: true,
  budgetLineId: true,
  amountBase: true,
  status: true,
  createdAt: true,
  closedAt: true,
  closedById: true,
} as const;

function toRow(
  r: Omit<CommitmentRow, 'amountBase' | 'status'> & {
    amountBase: Money;
    status: string;
  },
): CommitmentRow {
  return { ...r, amountBase: text(r.amountBase), status: r.status as CommitmentStatus };
}

/** Commitments and the request facts of the budget check (module budget). */
export class CommitmentRepository extends BaseRepository {
  async list(query: CommitmentListQuery): Promise<CommitmentRow[]> {
    const rows = await this.db.commitment.findMany({
      where: query,
      orderBy: { createdAt: 'desc' },
      take: 1000,
      select: fields,
    });
    return rows.map(toRow);
  }

  async find(id: string): Promise<CommitmentRow | null> {
    const row = await this.db.commitment.findUnique({ where: { id }, select: fields });
    return row ? toRow(row) : null;
  }

  async openOn(lineIds: readonly string[]): Promise<CommitmentRow[]> {
    if (lineIds.length === 0) return [];
    const rows = await this.db.commitment.findMany({
      where: { budgetLineId: { in: [...lineIds] }, status: 'OPEN' },
      select: fields,
    });
    return rows.map(toRow);
  }

  async ofTicket(ticketId: string): Promise<CommitmentRow[]> {
    const rows = await this.db.commitment.findMany({ where: { ticketId }, select: fields });
    return rows.map(toRow);
  }

  async create(data: {
    ticketId: string;
    budgetLineId: string;
    amountBase: string;
  }): Promise<string> {
    const id = this.newId();
    await this.db.commitment.create({ data: { id, ...data } });
    return id;
  }

  async setAmount(id: string, amountBase: string): Promise<void> {
    await this.db.commitment.update({ where: { id }, data: { amountBase } });
  }

  /** Close an OPEN commitment; false when it was no longer open. */
  async close(
    id: string,
    status: 'RELEASED' | 'CANCELLED',
    at: Date,
    byId: string | null,
    expenseId: string | null = null,
  ): Promise<boolean> {
    const { count } = await this.db.commitment.updateMany({
      where: { id, status: 'OPEN' },
      data: { status, closedAt: at, closedById: byId, releasedByExpenseId: expenseId },
    });
    return count === 1;
  }

  /** Sum of RECORDED expenses per ticket, as text. */
  async recordedByTicket(ticketIds: readonly string[]): Promise<Map<string, string>> {
    if (ticketIds.length === 0) return new Map();
    const rows = await this.db.expense.groupBy({
      by: ['ticketId'],
      where: { ticketId: { in: [...new Set(ticketIds)] }, status: 'RECORDED' },
      _sum: { amountBase: true },
    });
    return new Map(
      rows.flatMap((r) =>
        r.ticketId && r._sum.amountBase ? [[r.ticketId, text(r._sum.amountBase)]] : [],
      ),
    );
  }

  // --- requests ---

  async ticket(id: string): Promise<TicketBudget | null> {
    const row = await this.db.ticket.findFirst({
      where: { id, ...notDeleted },
      select: {
        id: true,
        requesterId: true,
        onBehalfOfId: true,
        catalogItemId: true,
        estimatedCost: true,
        budgetLineId: true,
        overBudget: true,
      },
    });
    return row
      ? { ...row, estimatedCost: row.estimatedCost ? text(row.estimatedCost) : null }
      : null;
  }

  async setTicketBudget(
    id: string,
    data: { estimatedCost: string; budgetLineId?: string | null; overBudget?: boolean },
  ): Promise<void> {
    await this.db.ticket.update({ where: { id }, data });
  }

  async item(id: string): Promise<{
    budgetCheck: string;
    costCategoryId: string | null;
    defaultEstimatedCost: string | null;
  } | null> {
    const row = await this.db.catalogItem.findFirst({
      where: { id },
      select: { budgetCheck: true, costCategoryId: true, defaultEstimatedCost: true },
    });
    return row
      ? {
          ...row,
          defaultEstimatedCost: row.defaultEstimatedCost ? text(row.defaultEstimatedCost) : null,
        }
      : null;
  }

  async departmentOf(userId: string): Promise<string | null> {
    const row = await this.db.user.findFirst({
      where: { id: userId },
      select: { departmentId: true },
    });
    return row?.departmentId ?? null;
  }
}
