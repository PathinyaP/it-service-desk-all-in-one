import { BaseRepository, notDeleted } from '@itdesk/db';
import type {
  ApprovalChannel,
  ApprovalRule,
  ApprovalStatus,
  ApprovalStepCondition,
  ApproverType,
} from '@itdesk/shared';

export interface StepData {
  approverType: ApproverType;
  approverRef: string | null;
  rule: ApprovalRule;
  condition: ApprovalStepCondition | null;
  conditionAmount: string | null;
}

export interface StepRow extends StepData {
  id: string;
  sortOrder: number;
}

export interface ChainData {
  name: string;
  description: string | null;
  isActive: boolean;
  steps: readonly StepData[];
}

export interface ChainRow extends Omit<ChainData, 'steps'> {
  id: string;
  steps: StepRow[];
  itemCount: number;
}

export interface ApprovalRow {
  id: string;
  ticketId: string;
  chainId: string | null;
  stepId: string | null;
  stepOrder: number;
  approverId: string;
  status: ApprovalStatus;
  comment: string | null;
  decidedAt: Date | null;
  decidedVia: ApprovalChannel | null;
  /** JSON text of the budget at decision time. */
  budgetSnapshot: string | null;
  createdAt: Date;
}

export interface TicketFacts {
  id: string;
  number: string;
  title: string;
  descriptionHtml: string;
  requesterId: string;
  catalogItemId: string | null;
  catalogItemName: string | null;
  approvalChainId: string | null;
}

const chainSelect = {
  id: true,
  name: true,
  description: true,
  isActive: true,
  steps: {
    orderBy: { sortOrder: 'asc' },
    select: {
      id: true,
      sortOrder: true,
      approverType: true,
      approverRef: true,
      rule: true,
      condition: true,
      conditionAmount: true,
    },
  },
  _count: { select: { catalogItems: { where: notDeleted } } },
} as const;

/** Approval chains with their steps, and approval rows per ticket and approver. */
export class ApprovalRepository extends BaseRepository {
  // --- chains ---

  async listChains(): Promise<ChainRow[]> {
    const rows = await this.db.approvalChain.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: chainSelect,
    });
    return rows.map(toChain);
  }

  async findChain(id: string): Promise<ChainRow | null> {
    const row = await this.db.approvalChain.findFirst({
      where: { id, ...notDeleted },
      select: chainSelect,
    });
    return row ? toChain(row) : null;
  }

  async createChain(data: ChainData): Promise<string> {
    const id = this.newId();
    await this.transaction(async (tx) => {
      const { steps, ...rest } = data;
      await tx.approvalChain.create({ data: { id, ...rest } });
      await tx.approvalStep.createMany({ data: this.stepRows(id, steps) });
    });
    return id;
  }

  /** Steps are replaced; approvals in flight keep their step order (see the service). */
  async updateChain(id: string, data: ChainData): Promise<void> {
    await this.transaction(async (tx) => {
      const { steps, ...rest } = data;
      await tx.approvalChain.update({ where: { id }, data: rest });
      await tx.approvalStep.deleteMany({ where: { chainId: id } });
      await tx.approvalStep.createMany({ data: this.stepRows(id, steps) });
    });
  }

  async deleteChain(id: string, at: Date): Promise<void> {
    await this.db.approvalChain.update({
      where: { id },
      data: { deletedAt: at, isActive: false },
    });
  }

  // --- approvals ---

  async create(
    rows: readonly Omit<
      ApprovalRow,
      'id' | 'status' | 'comment' | 'decidedAt' | 'decidedVia' | 'budgetSnapshot' | 'createdAt'
    >[],
  ): Promise<string[]> {
    const data = rows.map((r) => ({ id: this.newId(), ...r }));
    if (data.length > 0) await this.db.approval.createMany({ data });
    return data.map((r) => r.id);
  }

  async find(id: string): Promise<ApprovalRow | null> {
    const row = await this.db.approval.findFirst({ where: { id } });
    return row ? toApproval(row) : null;
  }

  async ofTicket(ticketId: string): Promise<ApprovalRow[]> {
    const rows = await this.db.approval.findMany({
      where: { ticketId },
      orderBy: [{ stepOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toApproval);
  }

  async ofApprover(approverId: string, status?: ApprovalStatus): Promise<ApprovalRow[]> {
    const rows = await this.db.approval.findMany({
      where: { approverId, ...(status ? { status } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return rows.map(toApproval);
  }

  /** Decide a pending row; false when it was no longer pending (decided in parallel). */
  async decide(
    id: string,
    status: 'APPROVED' | 'REJECTED',
    comment: string | null,
    via: ApprovalChannel,
    at: Date,
    budgetSnapshot: string | null = null,
  ): Promise<boolean> {
    const { count } = await this.db.approval.updateMany({
      where: { id, status: 'PENDING' },
      data: { status, comment, decidedVia: via, decidedAt: at, budgetSnapshot },
    });
    return count === 1;
  }

  /** Cancel the still pending rows of a ticket (one step, or all). */
  async cancelPending(ticketId: string, stepOrder?: number): Promise<void> {
    await this.db.approval.updateMany({
      where: { ticketId, status: 'PENDING', ...(stepOrder === undefined ? {} : { stepOrder }) },
      data: { status: 'CANCELLED' },
    });
  }

  // --- lookups ---

  async ticket(id: string): Promise<TicketFacts | null> {
    const row = await this.db.ticket.findFirst({
      where: { id, ...notDeleted },
      select: {
        id: true,
        number: true,
        title: true,
        descriptionHtml: true,
        requesterId: true,
        catalogItemId: true,
      },
    });
    if (!row) return null;
    const item = row.catalogItemId
      ? await this.db.catalogItem.findFirst({
          where: { id: row.catalogItemId },
          select: { name: true, approvalChainId: true },
        })
      : null;
    return {
      ...row,
      catalogItemName: item?.name ?? null,
      approvalChainId: item?.approvalChainId ?? null,
    };
  }

  async tickets(
    ids: readonly string[],
  ): Promise<Map<string, { number: string; title: string; requesterId: string }>> {
    const rows = await this.db.ticket.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, number: true, title: true, requesterId: true },
    });
    return new Map(rows.map(({ id, ...r }) => [id, r]));
  }

  async managerOf(userId: string): Promise<string | null> {
    const row = await this.db.user.findFirst({
      where: { id: userId },
      select: { managerId: true },
    });
    return row?.managerId ?? null;
  }

  /** Which of these users are active. */
  async activeUsers(ids: readonly (string | null)[]): Promise<Set<string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Set();
    const rows = await this.db.user.findMany({
      where: { id: { in: wanted }, isActive: true, ...notDeleted },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  async activeTeamMembers(teamId: string): Promise<string[]> {
    const rows = await this.db.teamMember.findMany({
      where: {
        teamId,
        team: { isActive: true, ...notDeleted },
        user: { isActive: true, ...notDeleted },
      },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async activeTeamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  /** Display names of users and teams by id. */
  async names(
    userIds: readonly (string | null)[],
    teamIds: readonly (string | null)[] = [],
  ): Promise<Map<string, string>> {
    const only = (ids: readonly (string | null)[]) => [
      ...new Set(ids.flatMap((id) => (id ? [id] : []))),
    ];
    const [users, teams] = await Promise.all([
      this.db.user.findMany({
        where: { id: { in: only(userIds) } },
        select: { id: true, displayName: true },
      }),
      this.db.team.findMany({
        where: { id: { in: only(teamIds) } },
        select: { id: true, name: true },
      }),
    ]);
    return new Map([
      ...users.map((u) => [u.id, u.displayName] as const),
      ...teams.map((t) => [t.id, t.name] as const),
    ]);
  }

  private stepRows(chainId: string, steps: readonly StepData[]) {
    return steps.map((s, index) => ({ id: this.newId(), chainId, sortOrder: index + 1, ...s }));
  }
}

function toChain(row: {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  steps: {
    id: string;
    sortOrder: number;
    approverType: string;
    approverRef: string | null;
    rule: string;
    condition: string | null;
    conditionAmount: { toFixed: (digits: number) => string } | null;
  }[];
  _count: { catalogItems: number };
}): ChainRow {
  const { _count, steps, ...rest } = row;
  return {
    ...rest,
    itemCount: _count.catalogItems,
    steps: steps.map((s) => ({
      ...s,
      approverType: s.approverType as ApproverType,
      rule: s.rule as ApprovalRule,
      condition: s.condition as ApprovalStepCondition | null,
      conditionAmount: s.conditionAmount?.toFixed(2) ?? null,
    })),
  };
}

function toApproval(row: {
  id: string;
  ticketId: string;
  chainId: string | null;
  stepId: string | null;
  stepOrder: number;
  approverId: string;
  status: string;
  comment: string | null;
  decidedAt: Date | null;
  decidedVia: string | null;
  budgetSnapshot: string | null;
  createdAt: Date;
}): ApprovalRow {
  return {
    ...row,
    status: row.status as ApprovalStatus,
    decidedVia: row.decidedVia as ApprovalChannel | null,
  };
}
