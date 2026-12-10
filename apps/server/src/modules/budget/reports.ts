import {
  chargesBetween,
  elapsedPeriods,
  fiscalPeriodOf,
  fiscalYearRange,
  fromCents,
  TERM_MONTHS,
  toBaseCents,
  toCents,
  usedPercent,
  type BudgetReport,
  type BudgetReportName,
  type budgetReportQuerySchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import type { SettingsService } from '../../core/settings/service.ts';
import type { ExpenseRepository } from './expenses-repo.ts';
import type { BudgetLedger } from './ledger.ts';
import { currentPeriodCents } from './plans.ts';
import type { BudgetPlanRepository, LineRow } from './plans-repo.ts';
import type { RecurringCostRepository, RecurringRow } from './recurring-repo.ts';
import type { BudgetReportRepository, SpendRow } from './reports-repo.ts';

type Query = z.infer<typeof budgetReportQuerySchema>;
type Cell = string | number | null;
type Row = Record<string, Cell>;

const DAY = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);
const shiftDays = (date: string, days: number) =>
  day(new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY));
/** Columns holding money (cents while building, decimal text in the result). */
const MONEY = new Set([
  'budget',
  'actual',
  'committed',
  'available',
  'original',
  'current',
  'change',
  'ytdBudget',
  'ytdActual',
  'ytdVariance',
  'recurring',
  'forecast',
  'variance',
  'amountBase',
  'fySpend',
  'last12Months',
  'purchaseCost',
  'expenses',
  'recurringPerYear',
  'spentToDate',
]);
const add = (map: Map<string, number>, key: string, cents: number) =>
  map.set(key, (map.get(key) ?? 0) + cents);
const ccKey = (categoryId: string, departmentId: string) => `${categoryId}|${departmentId}`;
/** One term's charge of a recurring cost in base currency, in cents. */
const chargeCents = (c: RecurringRow) => toBaseCents(toCents(c.amount), c.fxRate);

/**
 * Budget reports (docs/12 §4), all in base currency: budget vs actual vs committed, variance,
 * forecast, renewals, top vendors, cost per asset and per system. Actual = RECORDED expenses of
 * the fiscal year (posting period); budget = the year's active plan with approved transfers.
 */
export class BudgetReports {
  private readonly repo: BudgetReportRepository;
  private readonly plans: BudgetPlanRepository;
  private readonly expenses: ExpenseRepository;
  private readonly recurring: RecurringCostRepository;
  private readonly ledger: BudgetLedger;
  private readonly settings: SettingsService;
  private readonly now: () => Date;

  constructor(options: {
    repo: BudgetReportRepository;
    plans: BudgetPlanRepository;
    expenses: ExpenseRepository;
    recurring: RecurringCostRepository;
    ledger: BudgetLedger;
    settings: SettingsService;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.plans = options.plans;
    this.expenses = options.expenses;
    this.recurring = options.recurring;
    this.ledger = options.ledger;
    this.settings = options.settings;
    this.now = options.now ?? (() => new Date());
  }

  async build(name: BudgetReportName, query: Query): Promise<BudgetReport> {
    const [startMonth, baseCurrency] = await Promise.all([
      this.settings.get('budget.fiscalYearStartMonth'),
      this.settings.get('budget.baseCurrency'),
    ]);
    const fy = query.fiscalYear ?? fiscalPeriodOf(this.now(), startMonth).fiscalYear;
    const today = day(this.now());
    const ctx = { fy, startMonth, today };
    const [columns, rows, perYear] = await this.table(name, query, ctx);
    return {
      report: name,
      fiscalYear: perYear ? fy : null,
      baseCurrency,
      columns,
      rows: rows.map((r) =>
        Object.fromEntries(
          columns.map((c) => {
            const v = r[c] ?? null;
            return [c, MONEY.has(c) && typeof v === 'number' ? fromCents(v) : v];
          }),
        ),
      ),
      totals: totalsOf(columns, rows),
    };
  }

  /** Header + rows as text, for CSV/XLSX. */
  toTable(report: BudgetReport): string[][] {
    return [
      report.columns,
      ...report.rows.map((r) => report.columns.map((c) => String(r[c] ?? ''))),
    ];
  }

  private table(
    name: BudgetReportName,
    query: Query,
    ctx: { fy: number; startMonth: number; today: string },
  ): Promise<[string[], Row[], boolean]> {
    switch (name) {
      case 'budget-vs-actual':
        return this.budgetVsActual(ctx.fy, query);
      case 'variance':
        return this.variance(ctx);
      case 'forecast':
        return this.forecast(ctx);
      case 'renewals':
        return this.renewals(ctx.today, query.days);
      case 'top-vendors':
        return this.topVendors(ctx.fy, ctx.today);
      case 'cost-per-asset':
        return this.costPerAsset();
      case 'cost-per-system':
        return this.costPerSystem(ctx.fy);
    }
  }

  // --- reports ---

  private async budgetVsActual(fy: number, query: Query): Promise<[string[], Row[], boolean]> {
    const { lines, periods } = await this.activePeriods(fy);
    const [usage, spend, categories, names] = await Promise.all([
      this.ledger.usage(await this.ledger.activeLines(fy)),
      this.repo.spend({ fiscalYear: fy }),
      this.repo.categoryInfo(),
      this.labels(lines, []),
    ]);
    const typeOf = (categoryId: string) => categories.get(categoryId)?.spendType ?? null;
    const keep = (categoryId: string) =>
      query.spendType === undefined || typeOf(categoryId) === query.spendType;
    const lineIds = new Set(lines.map((l) => l.id));
    const group = query.groupBy;
    const keyOf = (l: { id?: string | null; categoryId: string; departmentId: string }) =>
      group === 'line'
        ? (l.id ?? `unlinked|${ccKey(l.categoryId, l.departmentId)}`)
        : group === 'category'
          ? l.categoryId
          : l.departmentId;

    const budget = new Map<string, number>();
    const actual = new Map<string, number>();
    const committed = new Map<string, number>();
    const info = new Map<string, Row>();
    const describe = (
      key: string,
      l: { categoryId: string; departmentId: string },
      line: string | null,
    ) => {
      if (info.has(key)) return;
      info.set(key, {
        category: group === 'costCentre' ? null : names.category(l.categoryId),
        spendType: group === 'costCentre' ? null : typeOf(l.categoryId),
        costCentre: group === 'category' ? null : names.costCentre(l.departmentId),
        line,
      });
    };
    for (const l of lines.filter((x) => keep(x.categoryId))) {
      const cents = periods.get(l.id) ?? [];
      if (group === 'month') {
        cents.forEach((c, i) => add(budget, String(i + 1), c));
        continue;
      }
      const key = keyOf(l);
      describe(key, l, l.description ?? names.category(l.categoryId));
      add(
        budget,
        key,
        cents.reduce((a, b) => a + b, 0),
      );
      add(committed, key, usage.get(l.id)?.committed ?? 0);
    }
    for (const e of spend.filter((x) => keep(x.categoryId))) {
      const linked = e.budgetLineId !== null && lineIds.has(e.budgetLineId);
      const key =
        group === 'month' ? String(e.period) : keyOf({ ...e, id: linked ? e.budgetLineId : null });
      if (group !== 'month') describe(key, e, null);
      add(actual, key, toCents(e.amountBase));
    }

    if (group === 'month') {
      const rows = Array.from({ length: 12 }, (_, i) => {
        const key = String(i + 1);
        const b = budget.get(key) ?? 0;
        const a = actual.get(key) ?? 0;
        return {
          period: i + 1,
          budget: b,
          actual: a,
          available: b - a,
          usedPercent: usedPercent(a, b),
        };
      });
      return [['period', 'budget', 'actual', 'available', 'usedPercent'], rows, true];
    }
    const keys = [...new Set([...budget.keys(), ...actual.keys()])];
    const rows = keys.map((key) => {
      const b = budget.get(key) ?? 0;
      const a = actual.get(key) ?? 0;
      const c = committed.get(key) ?? 0;
      return {
        ...info.get(key),
        budget: b,
        actual: a,
        committed: c,
        available: b - a - c,
        usedPercent: usedPercent(a + c, b),
      };
    });
    rows.sort(byText('category', 'costCentre', 'line'));
    const head = {
      line: ['category', 'costCentre', 'line', 'spendType'],
      category: ['category', 'spendType'],
      costCentre: ['costCentre'],
    }[group];
    return [[...head, 'budget', 'actual', 'committed', 'available', 'usedPercent'], rows, true];
  }

  private async variance(ctx: {
    fy: number;
    startMonth: number;
    today: string;
  }): Promise<[string[], Row[], boolean]> {
    const { lines, periods } = await this.activePeriods(ctx.fy);
    const originalId = await this.repo.originalPlanId(ctx.fy);
    const original = originalId ? await this.plans.lines(originalId) : [];
    const [spend, names] = await Promise.all([
      this.repo.spend({ fiscalYear: ctx.fy }),
      this.labels([...lines, ...original], []),
    ]);
    const elapsed = elapsedPeriods(ctx.fy, ctx.startMonth, ctx.today);
    // Versions copy lines, so a line is the same when category, cost centre and text match.
    const match = (l: LineRow) => `${ccKey(l.categoryId, l.departmentId)}|${l.description ?? ''}`;
    const originalBy = new Map(original.map((l) => [match(l), toCents(l.annualAmount)]));
    const ytdActual = new Map<string, number>();
    for (const e of spend) {
      if (e.budgetLineId && e.period <= elapsed)
        add(ytdActual, e.budgetLineId, toCents(e.amountBase));
    }
    const describe = (l: LineRow) => ({
      category: names.category(l.categoryId),
      costCentre: names.costCentre(l.departmentId),
      line: l.description,
    });
    const rows: Row[] = lines.map((l) => {
      const cents = periods.get(l.id) ?? [];
      const current = cents.reduce((a, b) => a + b, 0);
      const orig = originalBy.get(match(l)) ?? 0;
      const ytdBudget = cents.slice(0, elapsed).reduce((a, b) => a + b, 0);
      const ytd = ytdActual.get(l.id) ?? 0;
      return {
        ...describe(l),
        original: orig,
        current,
        change: current - orig,
        ytdBudget,
        ytdActual: ytd,
        ytdVariance: ytdBudget - ytd,
      };
    });
    const kept = new Set(lines.map(match));
    for (const l of original.filter((o) => !kept.has(match(o)))) {
      const orig = toCents(l.annualAmount);
      rows.push({
        ...describe(l),
        original: orig,
        current: 0,
        change: -orig,
        ytdBudget: 0,
        ytdActual: 0,
        ytdVariance: 0,
      });
    }
    rows.sort(byText('category', 'costCentre', 'line'));
    return [
      [
        'category',
        'costCentre',
        'line',
        'original',
        'current',
        'change',
        'ytdBudget',
        'ytdActual',
        'ytdVariance',
      ],
      rows,
      true,
    ];
  }

  private async forecast(ctx: {
    fy: number;
    startMonth: number;
    today: string;
  }): Promise<[string[], Row[], boolean]> {
    const lines = await this.ledger.activeLines(ctx.fy);
    const [usage, spend, costs] = await Promise.all([
      this.ledger.usage(lines),
      this.repo.spend({ fiscalYear: ctx.fy }),
      this.recurring.running(),
    ]);
    const budget = new Map<string, number>();
    const actual = new Map<string, number>();
    const committed = new Map<string, number>();
    const recurring = new Map<string, number>();
    for (const l of lines) {
      add(budget, ccKey(l.categoryId, l.departmentId), l.currentCents);
      add(committed, ccKey(l.categoryId, l.departmentId), usage.get(l.id)?.committed ?? 0);
    }
    for (const e of spend) add(actual, ccKey(e.categoryId, e.departmentId), toCents(e.amountBase));
    const [fyStart, fyEnd] = fiscalYearRange(ctx.fy, ctx.startMonth);
    const tomorrow = shiftDays(ctx.today, 1);
    const from = tomorrow > fyStart ? tomorrow : fyStart;
    for (const c of costs) {
      // A cost with notice given stops before its renewal date.
      const noticeEnd = c.status === 'NOTICE_GIVEN' ? shiftDays(c.nextRenewalDate, -1) : null;
      const end = [c.endDate, noticeEnd].filter((d) => d !== null).sort()[0] ?? null;
      const n = chargesBetween(c.startDate, c.frequency, from, fyEnd, end).length;
      if (n > 0) add(recurring, ccKey(c.categoryId, c.departmentId), n * chargeCents(c));
    }
    const keys = [...new Set([...budget.keys(), ...actual.keys(), ...recurring.keys()])];
    const names = await this.labels(
      [],
      keys.map((k) => k.split('|') as [string, string]),
    );
    const rows: Row[] = keys.map((key) => {
      const [categoryId = '', departmentId = ''] = key.split('|');
      const b = budget.get(key) ?? 0;
      const a = actual.get(key) ?? 0;
      const c = committed.get(key) ?? 0;
      const r = recurring.get(key) ?? 0;
      return {
        category: names.category(categoryId),
        costCentre: names.costCentre(departmentId),
        budget: b,
        actual: a,
        committed: c,
        recurring: r,
        forecast: a + c + r,
        variance: b - (a + c + r),
      };
    });
    rows.sort(byText('category', 'costCentre'));
    return [
      [
        'category',
        'costCentre',
        'budget',
        'actual',
        'committed',
        'recurring',
        'forecast',
        'variance',
      ],
      rows,
      true,
    ];
  }

  private async renewals(today: string, days: number): Promise<[string[], Row[], boolean]> {
    const until = shiftDays(today, days);
    const costs = (await this.recurring.running()).filter(
      (c) => c.nextRenewalDate >= today && c.nextRenewalDate <= until,
    );
    const owners = await this.plans.userNames(costs.map((c) => c.ownerUserId));
    const rows: Row[] = costs
      .sort((a, b) => a.nextRenewalDate.localeCompare(b.nextRenewalDate))
      .map((c) => ({
        renewalDate: c.nextRenewalDate,
        name: c.name,
        vendor: c.vendorName,
        owner: c.ownerUserId ? (owners.get(c.ownerUserId) ?? null) : null,
        frequency: c.frequency,
        amount: c.amount,
        currency: c.currency,
        amountBase: chargeCents(c),
        autoRenew: c.autoRenew ? 'yes' : 'no',
        status: c.status,
      }));
    return [
      [
        'renewalDate',
        'name',
        'vendor',
        'owner',
        'frequency',
        'amount',
        'currency',
        'amountBase',
        'autoRenew',
        'status',
      ],
      rows,
      false,
    ];
  }

  private async topVendors(fy: number, today: string): Promise<[string[], Row[], boolean]> {
    const since = new Date(`${shiftDays(today, -365)}T00:00:00Z`);
    const [inYear, recent, vendors] = await Promise.all([
      this.repo.spend({ fiscalYear: fy }),
      this.repo.spend({ since }),
      this.expenses.vendors(),
    ]);
    const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
    const label = new Map<string, string | null>();
    const keyOf = (e: SpendRow) => {
      const key = e.vendorId ?? (e.vendorName ? `name:${e.vendorName.toLowerCase()}` : 'none');
      if (!label.has(key)) {
        label.set(key, e.vendorId ? (vendorName.get(e.vendorId) ?? e.vendorName) : e.vendorName);
      }
      return key;
    };
    const fySpend = new Map<string, number>();
    const last12 = new Map<string, number>();
    for (const e of inYear) add(fySpend, keyOf(e), toCents(e.amountBase));
    for (const e of recent) add(last12, keyOf(e), toCents(e.amountBase));
    const rows: Row[] = [...label.keys()]
      .map((key) => ({
        vendor: label.get(key) ?? null,
        fySpend: fySpend.get(key) ?? 0,
        last12Months: last12.get(key) ?? 0,
      }))
      .sort((a, b) => b.fySpend - a.fySpend || b.last12Months - a.last12Months)
      .slice(0, 50);
    return [['vendor', 'fySpend', 'last12Months'], rows, true];
  }

  private async costPerAsset(): Promise<[string[], Row[], boolean]> {
    const [spent, costs] = await Promise.all([this.repo.spendByAsset(), this.recurring.running()]);
    const perYear = new Map<string, number>();
    for (const c of costs) if (c.assetId) add(perYear, c.assetId, yearly(c));
    const assets = await this.repo.assets([...spent.keys(), ...perYear.keys()]);
    const rows: Row[] = assets.map((a) => {
      // shortcut: purchase cost is taken as base currency; convert when assets carry other currencies.
      const purchase = a.cost ? toCents(a.cost) : 0;
      const expenses = toCents(spent.get(a.id) ?? '0');
      return {
        assetTag: a.assetTag,
        asset: a.name,
        purchaseCost: purchase,
        expenses,
        spentToDate: purchase + expenses,
        recurringPerYear: perYear.get(a.id) ?? 0,
      };
    });
    return [
      ['assetTag', 'asset', 'purchaseCost', 'expenses', 'spentToDate', 'recurringPerYear'],
      rows,
      false,
    ];
  }

  private async costPerSystem(fy: number): Promise<[string[], Row[], boolean]> {
    const [lines, spend, costs] = await Promise.all([
      this.ledger.activeLines(fy),
      this.repo.spend({ fiscalYear: fy }),
      this.recurring.running(),
    ]);
    const systemOfLine = new Map(lines.flatMap((l) => (l.systemId ? [[l.id, l.systemId]] : [])));
    const budget = new Map<string, number>();
    const actual = new Map<string, number>();
    const perYear = new Map<string, number>();
    for (const l of lines) if (l.systemId) add(budget, l.systemId, l.currentCents);
    for (const e of spend) {
      const system = e.budgetLineId ? systemOfLine.get(e.budgetLineId) : undefined;
      if (system) add(actual, system, toCents(e.amountBase));
    }
    for (const c of costs) if (c.systemId) add(perYear, c.systemId, yearly(c));
    const ids = [...new Set([...budget.keys(), ...perYear.keys()])];
    const names = await this.plans.systemNames(ids);
    const rows: Row[] = ids.map((id) => ({
      system: names.get(id) ?? null,
      budget: budget.get(id) ?? 0,
      actual: actual.get(id) ?? 0,
      recurringPerYear: perYear.get(id) ?? 0,
    }));
    rows.sort(byText('system'));
    return [['system', 'budget', 'actual', 'recurringPerYear'], rows, true];
  }

  // --- helpers ---

  /** Active plan lines of the year with current (planned + approved transfers) period cents. */
  private async activePeriods(
    fy: number,
  ): Promise<{ lines: LineRow[]; periods: Map<string, number[]> }> {
    const planId = await this.plans.activePlanId(fy);
    if (!planId) return { lines: [], periods: new Map() };
    const [lines, transfers] = await Promise.all([
      this.plans.lines(planId),
      this.plans.transfers(planId),
    ]);
    return { lines, periods: currentPeriodCents(lines, transfers) };
  }

  private async labels(
    lines: readonly { categoryId: string; departmentId: string }[],
    pairs: readonly [string, string][],
  ): Promise<{
    category: (id: string) => string | null;
    costCentre: (id: string) => string | null;
  }> {
    const [categories, departments] = await Promise.all([
      this.repo.categoryInfo(),
      this.plans.departmentInfo([...lines.map((l) => l.departmentId), ...pairs.map((p) => p[1])]),
    ]);
    return {
      category: (id) => {
        const c = categories.get(id);
        return c ? `${c.code} · ${c.name}` : null;
      },
      costCentre: (id) => {
        const d = departments.get(id);
        return d ? (d.costCentreCode ? `${d.costCentreCode} · ${d.name}` : d.name) : null;
      },
    };
  }
}

/** A recurring cost's charges over one year, in base cents. */
const yearly = (c: RecurringRow) => (chargeCents(c) * 12) / TERM_MONTHS[c.frequency];

function totalsOf(columns: readonly string[], rows: readonly Row[]): Record<string, Cell> | null {
  const money = columns.filter((c) => MONEY.has(c));
  if (money.length === 0 || rows.length === 0) return null;
  return Object.fromEntries(
    columns.map((c) => [
      c,
      money.includes(c) ? fromCents(rows.reduce((sum, r) => sum + (Number(r[c]) || 0), 0)) : null,
    ]),
  );
}

function byText(...keys: string[]) {
  return (a: Row, b: Row) => {
    for (const k of keys) {
      const diff = String(a[k] ?? '￿').localeCompare(String(b[k] ?? '￿'));
      if (diff !== 0) return diff;
    }
    return 0;
  };
}
