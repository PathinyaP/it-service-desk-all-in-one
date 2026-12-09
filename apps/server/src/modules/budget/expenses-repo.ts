import { BaseRepository, notDeleted } from '@itdesk/db';
import type { ExpenseListQuery, ExpenseStatus } from '@itdesk/shared';

type Money = { toFixed: (digits: number) => string };
const text = (value: Money): string => value.toFixed(2);
/** "35.250000" → "35.25", "1.000000" → "1". */
const rate = (value: Money): string => value.toFixed(6).replace(/\.?0+$/, '');
const invoiceKey = (invoiceNo: string | null) => invoiceNo?.toLowerCase() ?? null;

/** What the service stores; amounts as decimal text. */
export interface ExpenseData {
  expenseDate: Date;
  fiscalYear: number;
  period: number;
  vendorId: string | null;
  vendorName: string | null;
  invoiceNo: string | null;
  poNo: string | null;
  description: string;
  categoryId: string;
  departmentId: string;
  budgetLineId: string | null;
  amountNet: string;
  vatAmount: string;
  whtAmount: string;
  currency: string;
  fxRate: string;
  amountBase: string;
  ticketId: string | null;
  assetId: string | null;
  recurringCostId: string | null;
}

export interface ExpenseRow extends ExpenseData {
  id: string;
  status: ExpenseStatus;
  voidReason: string | null;
  createdById: string | null;
  createdAt: Date;
  categoryCode: string;
  categoryName: string;
}

const fields = {
  id: true,
  expenseDate: true,
  fiscalYear: true,
  period: true,
  vendorId: true,
  vendorName: true,
  invoiceNo: true,
  poNo: true,
  description: true,
  categoryId: true,
  departmentId: true,
  budgetLineId: true,
  amountNet: true,
  vatAmount: true,
  whtAmount: true,
  currency: true,
  fxRate: true,
  amountBase: true,
  ticketId: true,
  assetId: true,
  recurringCostId: true,
  status: true,
  voidReason: true,
  createdById: true,
  createdAt: true,
  category: { select: { code: true, name: true } },
} as const;

type Selected = Omit<
  ExpenseRow,
  | 'amountNet'
  | 'vatAmount'
  | 'whtAmount'
  | 'fxRate'
  | 'amountBase'
  | 'status'
  | 'categoryCode'
  | 'categoryName'
> & {
  amountNet: Money;
  vatAmount: Money;
  whtAmount: Money;
  fxRate: Money;
  amountBase: Money;
  status: string;
  category: { code: string; name: string };
};

function toRow({ category, ...r }: Selected): ExpenseRow {
  return {
    ...r,
    amountNet: text(r.amountNet),
    vatAmount: text(r.vatAmount),
    whtAmount: text(r.whtAmount),
    fxRate: rate(r.fxRate),
    amountBase: text(r.amountBase),
    status: r.status as ExpenseStatus,
    categoryCode: category.code,
    categoryName: category.name,
  };
}

/** Expenses and expense imports (module budget). Expenses are never deleted. */
export class ExpenseRepository extends BaseRepository {
  // shortcut: newest 1000 only, no paging; add paging when registers grow past that.
  async list(query: ExpenseListQuery): Promise<ExpenseRow[]> {
    const { q, ...filters } = query;
    const rows = await this.db.expense.findMany({
      where: {
        ...filters,
        ...(q
          ? {
              OR: [
                { invoiceNo: { contains: q } },
                { poNo: { contains: q } },
                { vendorName: { contains: q } },
                { description: { contains: q } },
              ],
            }
          : {}),
      },
      orderBy: [{ expenseDate: 'desc' }, { createdAt: 'desc' }],
      take: 1000,
      select: fields,
    });
    return rows.map(toRow);
  }

  async find(id: string): Promise<ExpenseRow | null> {
    const row = await this.db.expense.findUnique({ where: { id }, select: fields });
    return row ? toRow(row) : null;
  }

  async create(
    data: ExpenseData & { status: ExpenseStatus; createdById: string | null },
  ): Promise<string> {
    const id = this.newId();
    await this.db.expense.create({ data: { id, ...data, invoiceKey: invoiceKey(data.invoiceNo) } });
    return id;
  }

  async update(
    id: string,
    data: Partial<ExpenseData> & { status?: ExpenseStatus; voidReason?: string },
  ): Promise<void> {
    await this.db.expense.update({
      where: { id },
      data: {
        ...data,
        ...(data.invoiceNo === undefined ? {} : { invoiceKey: invoiceKey(data.invoiceNo) }),
      },
    });
  }

  /** Not-void expenses with one of these invoice numbers (any case), for the duplicate check. */
  async byInvoiceNos(
    invoiceNos: readonly string[],
  ): Promise<
    { id: string; vendorId: string | null; vendorName: string | null; invoiceNo: string }[]
  > {
    if (invoiceNos.length === 0) return [];
    const keys = [...new Set(invoiceNos.map((i) => i.toLowerCase()))];
    const rows = await this.db.expense.findMany({
      where: { invoiceKey: { in: keys }, status: { not: 'VOID' } },
      select: { id: true, vendorId: true, vendorName: true, invoiceNo: true },
    });
    return rows.map((r) => ({ ...r, invoiceNo: r.invoiceNo ?? '' }));
  }

  /** Sum of RECORDED expenses (base currency) per budget line. */
  async actuals(lineIds: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.expense.groupBy({
      by: ['budgetLineId'],
      where: { budgetLineId: { in: [...lineIds] }, status: 'RECORDED' },
      _sum: { amountBase: true },
    });
    return new Map(
      rows.flatMap((r) =>
        r.budgetLineId && r._sum.amountBase ? [[r.budgetLineId, text(r._sum.amountBase)]] : [],
      ),
    );
  }

  async createImport(
    run: {
      fileName: string | null;
      mapping: string;
      rowCount: number;
      skippedCount: number;
      importedById: string;
    },
    expenses: readonly (ExpenseData & { createdById: string })[],
  ): Promise<string> {
    return this.transaction(async (tx) => {
      const importId = this.newId();
      await tx.expenseImport.create({
        data: { id: importId, ...run, createdCount: expenses.length },
      });
      await tx.expense.createMany({
        data: expenses.map((e) => ({
          id: this.newId(),
          ...e,
          invoiceKey: invoiceKey(e.invoiceNo),
          status: 'RECORDED',
          sourceImportId: importId,
        })),
      });
      return importId;
    });
  }

  // --- lookups ---

  vendors(): Promise<
    { id: string; name: string; taxId: string | null; isActive: boolean; deleted: boolean }[]
  > {
    return this.db.vendor
      .findMany({ select: { id: true, name: true, taxId: true, isActive: true, deletedAt: true } })
      .then((rows) => rows.map(({ deletedAt, ...r }) => ({ ...r, deleted: deletedAt !== null })));
  }

  async ticketNumbers(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const rows = await this.db.ticket.findMany({
      where: { id: { in: ids.filter((i) => i !== null) } },
      select: { id: true, number: true },
    });
    return new Map(rows.map((r) => [r.id, r.number]));
  }

  async assetTags(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const rows = await this.db.asset.findMany({
      where: { id: { in: ids.filter((i) => i !== null) } },
      select: { id: true, assetTag: true },
    });
    return new Map(rows.map((r) => [r.id, r.assetTag]));
  }

  async ticketExists(id: string): Promise<boolean> {
    return (await this.db.ticket.count({ where: { id, ...notDeleted } })) > 0;
  }

  async assetExists(id: string): Promise<boolean> {
    return (await this.db.asset.count({ where: { id, ...notDeleted } })) > 0;
  }

  async recurringCostExists(id: string): Promise<boolean> {
    return (await this.db.recurringCost.count({ where: { id, ...notDeleted } })) > 0;
  }

  /** Whether the recurring cost already has an expense dated `date` (any status). */
  async hasRecurringCharge(recurringCostId: string, date: Date): Promise<boolean> {
    return (await this.db.expense.count({ where: { recurringCostId, expenseDate: date } })) > 0;
  }
}
