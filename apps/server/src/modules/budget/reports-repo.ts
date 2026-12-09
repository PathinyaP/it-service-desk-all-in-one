import { BaseRepository, notDeleted } from '@itdesk/db';

type Money = { toFixed: (digits: number) => string };
const text = (value: Money): string => value.toFixed(2);

export interface SpendRow {
  budgetLineId: string | null;
  categoryId: string;
  departmentId: string;
  fiscalYear: number;
  period: number;
  expenseDate: Date;
  vendorId: string | null;
  vendorName: string | null;
  assetId: string | null;
  amountBase: string;
}

/** Read-only queries of the budget reports (module budget). */
export class BudgetReportRepository extends BaseRepository {
  /** RECORDED expenses of a fiscal year, or dated on/after `since`. */
  async spend(where: { fiscalYear: number } | { since: Date }): Promise<SpendRow[]> {
    const rows = await this.db.expense.findMany({
      where: {
        status: 'RECORDED',
        ...('fiscalYear' in where
          ? { fiscalYear: where.fiscalYear }
          : { expenseDate: { gte: where.since } }),
      },
      select: {
        budgetLineId: true,
        categoryId: true,
        departmentId: true,
        fiscalYear: true,
        period: true,
        expenseDate: true,
        vendorId: true,
        vendorName: true,
        assetId: true,
        amountBase: true,
      },
    });
    return rows.map((r) => ({ ...r, amountBase: text(r.amountBase) }));
  }

  /** RECORDED expenses linked to assets, summed per asset. */
  async spendByAsset(): Promise<Map<string, string>> {
    const rows = await this.db.expense.groupBy({
      by: ['assetId'],
      where: { status: 'RECORDED', assetId: { not: null } },
      _sum: { amountBase: true },
    });
    return new Map(
      rows.flatMap((r) =>
        r.assetId && r._sum.amountBase ? [[r.assetId, text(r._sum.amountBase)]] : [],
      ),
    );
  }

  /** Lowest approved (or locked) version of the year: the original budget. */
  async originalPlanId(fiscalYear: number): Promise<string | null> {
    const row = await this.db.budgetPlan.findFirst({
      where: { fiscalYear, status: { in: ['APPROVED', 'LOCKED'] }, ...notDeleted },
      orderBy: { version: 'asc' },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async categoryInfo(): Promise<Map<string, { code: string; name: string; spendType: string }>> {
    const rows = await this.db.costCategory.findMany({
      select: { id: true, code: true, name: true, spendType: true },
    });
    return new Map(rows.map(({ id, ...r }) => [id, r]));
  }

  /** Live assets with a purchase cost or in `ids`. */
  async assets(
    ids: readonly string[],
  ): Promise<{ id: string; assetTag: string; name: string; cost: string | null }[]> {
    const rows = await this.db.asset.findMany({
      where: { ...notDeleted, OR: [{ cost: { not: null } }, { id: { in: [...ids] } }] },
      select: { id: true, assetTag: true, name: true, cost: true },
      orderBy: { assetTag: 'asc' },
    });
    return rows.map((r) => ({ ...r, cost: r.cost ? text(r.cost) : null }));
  }
}
