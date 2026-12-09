import { BaseRepository, notDeleted, type DbTx } from '@itdesk/db';
import type { BudgetPlanStatus, BudgetTransferStatus } from '@itdesk/shared';

type Money = { toFixed: (digits: number) => string };
const text = (value: Money): string => value.toFixed(2);

export interface PlanRow {
  id: string;
  fiscalYear: number;
  version: number;
  name: string;
  status: BudgetPlanStatus;
  notes: string | null;
  approvedById: string | null;
  approvedAt: Date | null;
  lockedAt: Date | null;
  createdAt: Date;
  /** Planned annual amounts of the (live) lines. */
  lineAmounts: string[];
}

export interface LineData {
  categoryId: string;
  departmentId: string;
  description: string | null;
  annualAmount: string;
  /** 12 planned amounts. */
  periods: string[];
  ownerUserId: string | null;
  systemId: string | null;
  notes: string | null;
}

export interface LineRow extends LineData {
  id: string;
  planId: string;
}

export interface TransferRow {
  id: string;
  planId: string;
  fromLineId: string;
  toLineId: string;
  period: number;
  amount: string;
  reason: string | null;
  status: BudgetTransferStatus;
  requestedById: string | null;
  approvedById: string | null;
  approvedAt: Date | null;
  createdAt: Date;
}

const planFields = {
  id: true,
  fiscalYear: true,
  version: true,
  name: true,
  status: true,
  notes: true,
  approvedById: true,
  approvedAt: true,
  lockedAt: true,
  createdAt: true,
  lines: { where: notDeleted, select: { annualAmount: true } },
} as const;

const lineFields = {
  id: true,
  planId: true,
  categoryId: true,
  departmentId: true,
  description: true,
  annualAmount: true,
  ownerUserId: true,
  systemId: true,
  notes: true,
  periods: { select: { period: true, amount: true }, orderBy: { period: 'asc' } },
} as const;

/** Budget plans, lines, periods and transfers. Only `modules/budget` uses it. */
export class BudgetPlanRepository extends BaseRepository {
  // --- plans ---

  async listPlans(fiscalYear?: number): Promise<PlanRow[]> {
    const rows = await this.db.budgetPlan.findMany({
      where: { ...notDeleted, ...(fiscalYear === undefined ? {} : { fiscalYear }) },
      orderBy: [{ fiscalYear: 'desc' }, { version: 'desc' }],
      select: planFields,
    });
    return rows.map(planRow);
  }

  async findPlan(id: string): Promise<PlanRow | null> {
    const row = await this.db.budgetPlan.findFirst({
      where: { id, ...notDeleted },
      select: planFields,
    });
    return row ? planRow(row) : null;
  }

  /** Highest APPROVED or LOCKED version of the year. */
  async activePlanId(fiscalYear: number): Promise<string | null> {
    const row = await this.db.budgetPlan.findFirst({
      where: { fiscalYear, status: { in: ['APPROVED', 'LOCKED'] }, ...notDeleted },
      orderBy: { version: 'desc' },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async openPlanExists(fiscalYear: number): Promise<boolean> {
    const count = await this.db.budgetPlan.count({
      where: { fiscalYear, status: { in: ['DRAFT', 'SUBMITTED'] }, ...notDeleted },
    });
    return count > 0;
  }

  async createPlan(
    data: { fiscalYear: number; name: string; notes: string | null; createdById: string | null },
    lines: readonly LineData[],
  ): Promise<string> {
    const id = this.newId();
    await this.transaction(async (tx) => {
      // Versions count deleted drafts too: (fiscalYear, version) is unique.
      const last = await tx.budgetPlan.findFirst({
        where: { fiscalYear: data.fiscalYear },
        orderBy: { version: 'desc' },
        select: { version: true },
      });
      await tx.budgetPlan.create({ data: { id, ...data, version: (last?.version ?? 0) + 1 } });
      for (const line of lines) await this.createLineIn(tx, id, line);
    });
    return id;
  }

  async updatePlan(
    id: string,
    data: {
      name?: string;
      notes?: string | null;
      status?: BudgetPlanStatus;
      approvedById?: string | null;
      approvedAt?: Date | null;
    },
  ): Promise<void> {
    await this.db.budgetPlan.update({ where: { id }, data });
  }

  /** Locks every approved version of the year. */
  async lockYear(fiscalYear: number, at: Date): Promise<void> {
    await this.db.budgetPlan.updateMany({
      where: { fiscalYear, status: 'APPROVED', ...notDeleted },
      data: { status: 'LOCKED', lockedAt: at },
    });
  }

  async deletePlan(id: string, at: Date): Promise<void> {
    await this.db.budgetPlan.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- lines ---

  async lines(planId: string): Promise<LineRow[]> {
    const rows = await this.db.budgetLine.findMany({
      where: { planId, ...notDeleted },
      orderBy: { createdAt: 'asc' },
      select: lineFields,
    });
    return rows.map(lineRow);
  }

  async findLine(id: string): Promise<LineRow | null> {
    const row = await this.db.budgetLine.findFirst({
      where: { id, ...notDeleted },
      select: lineFields,
    });
    return row ? lineRow(row) : null;
  }

  async createLines(planId: string, lines: readonly LineData[]): Promise<string[]> {
    return this.transaction(async (tx) => {
      const ids: string[] = [];
      for (const line of lines) ids.push(await this.createLineIn(tx, planId, line));
      return ids;
    });
  }

  async updateLine(id: string, data: LineData): Promise<void> {
    const { periods, ...rest } = data;
    await this.transaction(async (tx) => {
      await tx.budgetLine.update({ where: { id }, data: rest });
      for (const [index, amount] of periods.entries()) {
        await tx.budgetLinePeriod.update({
          where: { lineId_period: { lineId: id, period: index + 1 } },
          data: { amount },
        });
      }
    });
  }

  async deleteLine(id: string, at: Date): Promise<void> {
    await this.db.budgetLine.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- transfers ---

  async transfers(planId: string): Promise<TransferRow[]> {
    const rows = await this.db.budgetTransfer.findMany({
      where: { planId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(transferRow);
  }

  async findTransfer(id: string): Promise<TransferRow | null> {
    const row = await this.db.budgetTransfer.findUnique({ where: { id } });
    return row ? transferRow(row) : null;
  }

  async createTransfer(
    data: Omit<TransferRow, 'id' | 'status' | 'approvedById' | 'approvedAt' | 'createdAt'>,
  ): Promise<string> {
    const id = this.newId();
    await this.db.budgetTransfer.create({ data: { id, ...data } });
    return id;
  }

  async decideTransfer(
    id: string,
    status: BudgetTransferStatus,
    deciderId: string | null,
    at: Date,
  ): Promise<void> {
    await this.db.budgetTransfer.update({
      where: { id },
      data: { status, approvedById: deciderId, approvedAt: at },
    });
  }

  // --- lookups (other modules' tables, read only) ---

  async categories(): Promise<
    { id: string; code: string; name: string; isActive: boolean; deleted: boolean }[]
  > {
    const rows = await this.db.costCategory.findMany({
      select: { id: true, code: true, name: true, isActive: true, deletedAt: true },
    });
    return rows.map(({ deletedAt, ...r }) => ({ ...r, deleted: deletedAt !== null }));
  }

  departments(): Promise<
    { id: string; name: string; code: string | null; costCentreCode: string | null }[]
  > {
    return this.db.department.findMany({
      where: notDeleted,
      select: { id: true, name: true, code: true, costCentreCode: true },
    });
  }

  /** Every department name, deleted ones too (old lines keep showing theirs). */
  async departmentInfo(
    ids: readonly string[],
  ): Promise<Map<string, { name: string; costCentreCode: string | null }>> {
    const rows = await this.db.department.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true, costCentreCode: true },
    });
    return new Map(rows.map(({ id, ...r }) => [id, r]));
  }

  systems(): Promise<{ id: string; name: string; code: string }[]> {
    return this.db.system.findMany({
      where: notDeleted,
      select: { id: true, name: true, code: true },
    });
  }

  async systemNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const rows = await this.db.system.findMany({
      where: { id: { in: wanted } },
      select: { id: true, name: true },
    });
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  async userNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const rows = await this.db.user.findMany({
      where: { id: { in: wanted } },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  async activeUserExists(id: string): Promise<boolean> {
    return (await this.db.user.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  /** Active user ids by lower-case email. */
  async usersByEmails(emails: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({
      where: { emailNormalized: { in: [...emails] }, isActive: true, ...notDeleted },
      select: { id: true, emailNormalized: true },
    });
    return new Map(rows.map((r) => [r.emailNormalized, r.id]));
  }

  // --- helpers ---

  private async createLineIn(tx: DbTx, planId: string, line: LineData): Promise<string> {
    const { periods, ...rest } = line;
    const id = this.newId();
    await tx.budgetLine.create({ data: { id, planId, ...rest } });
    await tx.budgetLinePeriod.createMany({
      data: periods.map((amount, index) => ({
        id: this.newId(),
        lineId: id,
        period: index + 1,
        amount,
      })),
    });
    return id;
  }
}

function planRow(row: {
  id: string;
  fiscalYear: number;
  version: number;
  name: string;
  status: string;
  notes: string | null;
  approvedById: string | null;
  approvedAt: Date | null;
  lockedAt: Date | null;
  createdAt: Date;
  lines: { annualAmount: Money }[];
}): PlanRow {
  const { lines, ...rest } = row;
  return {
    ...rest,
    status: rest.status as BudgetPlanStatus,
    lineAmounts: lines.map((l) => text(l.annualAmount)),
  };
}

function lineRow(row: {
  id: string;
  planId: string;
  categoryId: string;
  departmentId: string;
  description: string | null;
  annualAmount: Money;
  ownerUserId: string | null;
  systemId: string | null;
  notes: string | null;
  periods: { period: number; amount: Money }[];
}): LineRow {
  const periods = Array.from({ length: 12 }, () => '0.00');
  for (const p of row.periods) periods[p.period - 1] = text(p.amount);
  return { ...row, annualAmount: text(row.annualAmount), periods };
}

function transferRow(row: {
  id: string;
  planId: string;
  fromLineId: string;
  toLineId: string;
  period: number;
  amount: Money;
  reason: string | null;
  status: string;
  requestedById: string | null;
  approvedById: string | null;
  approvedAt: Date | null;
  createdAt: Date;
}): TransferRow {
  return {
    ...row,
    amount: text(row.amount),
    status: row.status as BudgetTransferStatus,
  };
}
