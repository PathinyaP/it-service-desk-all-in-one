import { BaseRepository, notDeleted } from '@itdesk/db';
import type { RecurringCostStatus, RecurringFrequency } from '@itdesk/shared';

type Money = { toFixed: (digits: number) => string };
const day = (date: Date) => date.toISOString().slice(0, 10);
const asDate = (text: string) => new Date(`${text}T00:00:00Z`);

/** What the service stores; amounts as decimal text, dates as `yyyy-mm-dd`. */
export interface RecurringData {
  name: string;
  vendorId: string | null;
  vendorName: string | null;
  categoryId: string;
  departmentId: string;
  systemId: string | null;
  assetId: string | null;
  amount: string;
  currency: string;
  fxRate: string;
  frequency: RecurringFrequency;
  startDate: string;
  endDate: string | null;
  nextRenewalDate: string;
  noticeDays: number;
  autoRenew: boolean;
  ownerUserId: string | null;
  status: RecurringCostStatus;
  notes: string | null;
}

export interface RecurringRow extends RecurringData {
  id: string;
  noticeSentFor: string | null;
  categoryCode: string;
  categoryName: string;
  createdAt: Date;
}

const fields = {
  id: true,
  name: true,
  vendorId: true,
  vendorName: true,
  categoryId: true,
  departmentId: true,
  systemId: true,
  assetId: true,
  amount: true,
  currency: true,
  fxRate: true,
  frequency: true,
  startDate: true,
  endDate: true,
  nextRenewalDate: true,
  noticeDays: true,
  autoRenew: true,
  ownerUserId: true,
  status: true,
  noticeSentFor: true,
  notes: true,
  createdAt: true,
  category: { select: { code: true, name: true } },
} as const;

interface Selected {
  id: string;
  name: string;
  vendorId: string | null;
  vendorName: string | null;
  categoryId: string;
  departmentId: string;
  systemId: string | null;
  assetId: string | null;
  amount: Money;
  currency: string;
  fxRate: Money;
  frequency: string;
  startDate: Date;
  endDate: Date | null;
  nextRenewalDate: Date;
  noticeDays: number;
  autoRenew: boolean;
  ownerUserId: string | null;
  status: string;
  noticeSentFor: Date | null;
  notes: string | null;
  createdAt: Date;
  category: { code: string; name: string };
}

function toRow({ category, ...r }: Selected): RecurringRow {
  return {
    ...r,
    amount: r.amount.toFixed(2),
    fxRate: r.fxRate.toFixed(6).replace(/\.?0+$/, ''),
    frequency: r.frequency as RecurringFrequency,
    startDate: day(r.startDate),
    endDate: r.endDate ? day(r.endDate) : null,
    nextRenewalDate: day(r.nextRenewalDate),
    status: r.status as RecurringCostStatus,
    noticeSentFor: r.noticeSentFor ? day(r.noticeSentFor) : null,
    categoryCode: category.code,
    categoryName: category.name,
  };
}

function toDb(data: Partial<RecurringData>) {
  const { startDate, endDate, nextRenewalDate, ...rest } = data;
  return {
    ...rest,
    ...(startDate === undefined ? {} : { startDate: asDate(startDate) }),
    ...(endDate === undefined ? {} : { endDate: endDate === null ? null : asDate(endDate) }),
    ...(nextRenewalDate === undefined ? {} : { nextRenewalDate: asDate(nextRenewalDate) }),
  };
}

/** Recurring costs (module budget); soft-deleted. */
export class RecurringCostRepository extends BaseRepository {
  async list(status?: RecurringCostStatus): Promise<RecurringRow[]> {
    const rows = await this.db.recurringCost.findMany({
      where: { ...notDeleted, ...(status ? { status } : {}) },
      orderBy: [{ nextRenewalDate: 'asc' }, { name: 'asc' }],
      select: fields,
    });
    return rows.map(toRow);
  }

  /** Not ENDED, for the daily job. */
  async running(): Promise<RecurringRow[]> {
    const rows = await this.db.recurringCost.findMany({
      where: { ...notDeleted, status: { in: ['ACTIVE', 'NOTICE_GIVEN'] } },
      select: fields,
    });
    return rows.map(toRow);
  }

  async find(id: string): Promise<RecurringRow | null> {
    const row = await this.db.recurringCost.findFirst({
      where: { id, ...notDeleted },
      select: fields,
    });
    return row ? toRow(row) : null;
  }

  async create(data: RecurringData): Promise<string> {
    const id = this.newId();
    const { startDate, endDate, nextRenewalDate, ...rest } = data;
    await this.db.recurringCost.create({
      data: {
        id,
        ...rest,
        startDate: asDate(startDate),
        endDate: endDate === null ? null : asDate(endDate),
        nextRenewalDate: asDate(nextRenewalDate),
      },
    });
    return id;
  }

  async update(
    id: string,
    data: Partial<RecurringData> & { noticeSentFor?: string },
  ): Promise<void> {
    const { noticeSentFor, ...rest } = data;
    await this.db.recurringCost.update({
      where: { id },
      data: {
        ...toDb(rest),
        ...(noticeSentFor === undefined ? {} : { noticeSentFor: asDate(noticeSentFor) }),
      },
    });
  }

  async remove(id: string): Promise<void> {
    await this.db.recurringCost.update({ where: { id }, data: { deletedAt: new Date() } });
  }
}
