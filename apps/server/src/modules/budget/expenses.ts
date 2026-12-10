import {
  CsvError,
  EXPENSE_IMPORT_COLUMNS,
  EXPENSE_IMPORT_MAX_ROWS,
  FX_PATTERN,
  fiscalPeriodOf,
  fromCents,
  MONEY_PATTERN,
  parseCsvRecords,
  parseImportDate,
  toBaseCents,
  toCents,
  type Expense,
  type ExpenseDetail,
  type ExpenseImportColumn,
  type ExpenseImportIssue,
  type ExpenseImportResult,
  type ExpenseLineOption,
  type ExpenseListQuery,
  type ExpenseSettings,
  type expenseCreateSchema,
  type expenseImportRequestSchema,
  type expenseUpdateSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import { readXlsxRecords, type SheetRecords } from '../access/sheet.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { FileService } from '../files/service.ts';
import type { Principal } from '../rbac/principal.ts';
import type { ExpenseData, ExpenseRepository, ExpenseRow } from './expenses-repo.ts';
import type { BudgetLedger, LineWithCurrent } from './ledger.ts';
import type { BudgetPlanRepository } from './plans-repo.ts';

type Update = z.infer<typeof expenseUpdateSchema>;
type Create = z.infer<typeof expenseCreateSchema>;
type ImportInput = z.infer<typeof expenseImportRequestSchema>;

/** Attachment owner name (`Attachment.entity`). */
export const EXPENSE_FILES = 'Expense';

/** Same vendor (record, else name) and invoice number, ignoring case. */
const dupKey = (vendorId: string | null, vendorName: string | null, invoiceNo: string | null) =>
  invoiceNo && (vendorId ?? vendorName)
    ? `${(vendorId ?? `name:${vendorName ?? ''}`).toLowerCase()}|${invoiceNo.toLowerCase()}`
    : null;

/**
 * Expense register (docs/12 §3.3): record, change, void (never delete), link to a budget line of
 * the year's active plan, a ticket or an asset, attach invoices, import CSV/XLSX.
 */
export class ExpenseService {
  private readonly repo: ExpenseRepository;
  private readonly plans: BudgetPlanRepository;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly files: FileService;
  private readonly ledger: BudgetLedger;
  /** Told when an expense is recorded, so a covered commitment is released. */
  onRecorded: ((expenseId: string) => Promise<void>) | null = null;

  constructor(options: {
    repo: ExpenseRepository;
    plans: BudgetPlanRepository;
    ledger: BudgetLedger;
    audit: AuditService;
    settings: SettingsService;
    files: FileService;
  }) {
    this.repo = options.repo;
    this.plans = options.plans;
    this.ledger = options.ledger;
    this.audit = options.audit;
    this.settings = options.settings;
    this.files = options.files;
  }

  /** Any expense reader may open any expense file. */
  canDownload(principal: Principal): Promise<boolean> {
    return Promise.resolve(principal.has('expense.read') || principal.has('expense.manage'));
  }

  async formSettings(): Promise<ExpenseSettings> {
    const [baseCurrency, fiscalYearStartMonth, vatRates, whtRates] = await Promise.all([
      this.settings.get('budget.baseCurrency'),
      this.settings.get('budget.fiscalYearStartMonth'),
      this.settings.get('budget.vatRates'),
      this.settings.get('budget.whtRates'),
    ]);
    return { baseCurrency, fiscalYearStartMonth, vatRates, whtRates };
  }

  async list(query: ExpenseListQuery): Promise<Expense[]> {
    return this.views(await this.repo.list(query));
  }

  /** The register as CSV (docs/12 §4); base-currency and document amounts as stored. */
  /** The register as header + rows (CSV/XLSX export). */
  async exportRows(query: ExpenseListQuery): Promise<string[][]> {
    const columns = [
      'expenseDate',
      'fiscalYear',
      'period',
      'vendorName',
      'invoiceNo',
      'poNo',
      'description',
      'categoryCode',
      'costCentreCode',
      'departmentName',
      'budgetLineId',
      'amountNet',
      'vatAmount',
      'whtAmount',
      'currency',
      'fxRate',
      'amountBase',
      'status',
      'ticketNumber',
      'assetTag',
    ] as const;
    const rows = await this.list(query);
    return [[...columns], ...rows.map((r) => columns.map((c) => String(r[c] ?? '')))];
  }

  async get(id: string): Promise<ExpenseDetail> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    const [view] = await this.views([row]);
    const files = await this.files.viewsFor(EXPENSE_FILES, [id]);
    return { ...(view as Expense), attachments: files.get(id) ?? [] };
  }

  async create(input: Create, actor: AuditActor): Promise<{ id: string }> {
    const data = await this.resolve(input, null);
    await this.checkFiles(input.attachmentIds, actor.id);
    const id = await this.repo.create({ ...data, status: input.status, createdById: actor.id });
    await this.files.attachPending(input.attachmentIds, actor.id, {
      entity: EXPENSE_FILES,
      entityId: id,
    });
    await this.record(actor, 'budget.expense.created', id, { ...data, status: input.status });
    if (input.status === 'RECORDED') await this.onRecorded?.(id);
    return { id };
  }

  async update(id: string, input: Update, actor: AuditActor): Promise<void> {
    const before = await this.expense(id);
    if (before.status === 'VOID') throw statusError('A void expense cannot change');
    const data = await this.resolve(input, before);
    await this.checkFiles(input.attachmentIds, actor.id);
    await this.repo.update(id, data);
    await this.files.attachPending(input.attachmentIds, actor.id, {
      entity: EXPENSE_FILES,
      entityId: id,
    });
    await this.record(actor, 'budget.expense.updated', id, {
      ...data,
      attachments: input.attachmentIds.length,
    });
    if (before.status === 'RECORDED') await this.onRecorded?.(id);
  }

  /** DRAFT → RECORDED (counts as actual). */
  async confirm(id: string, actor: AuditActor): Promise<void> {
    const before = await this.expense(id);
    if (before.status !== 'DRAFT') throw statusError('Only a draft expense can be recorded');
    await this.repo.update(id, { status: 'RECORDED' });
    await this.record(actor, 'budget.expense.recorded', id, {});
    await this.onRecorded?.(id);
  }

  async void(id: string, reason: string, actor: AuditActor): Promise<void> {
    const before = await this.expense(id);
    if (before.status === 'VOID') throw statusError('The expense is already void');
    await this.repo.update(id, { status: 'VOID', voidReason: reason });
    await this.record(actor, 'budget.expense.voided', id, { reason, from: before.status });
  }

  /** Lines of the year's active plan for a category + cost centre, with what is left. */
  async lineOptions(query: {
    categoryId: string;
    departmentId: string;
    fiscalYear: number;
  }): Promise<ExpenseLineOption[]> {
    const lines = (await this.activeLines(query.fiscalYear)).filter(
      (l) => l.categoryId === query.categoryId && l.departmentId === query.departmentId,
    );
    const usage = await this.ledger.usage(lines);
    return lines.map((l) => {
      const u = usage.get(l.id) ?? { current: 0, actual: 0, committed: 0, available: 0 };
      return {
        id: l.id,
        description: l.description,
        currentAmount: fromCents(u.current),
        actualAmount: fromCents(u.actual),
        committedAmount: fromCents(u.committed),
        availableAmount: fromCents(u.available),
      };
    });
  }

  // --- import ---

  async importExpenses(input: ImportInput, actor: AuditActor): Promise<ExpenseImportResult> {
    let file: SheetRecords;
    try {
      file =
        input.format === 'XLSX'
          ? await readXlsxRecords(input.content)
          : parseCsvRecords(input.content);
    } catch (error) {
      if (error instanceof CsvError) {
        throw new AppError(400, 'csv_invalid', error.message, { line: error.line });
      }
      if (input.format === 'XLSX') {
        throw new AppError(400, 'csv_invalid', 'The XLSX file could not be read');
      }
      throw error;
    }
    const mapping: Partial<Record<ExpenseImportColumn, string>> =
      input.mapping ??
      Object.fromEntries(
        file.header
          .filter((h): h is ExpenseImportColumn =>
            (EXPENSE_IMPORT_COLUMNS as readonly string[]).includes(h),
          )
          .map((h) => [h, h]),
      );
    const required: ExpenseImportColumn[] = [
      'expenseDate',
      'description',
      'category',
      'department',
      'amountNet',
    ];
    const missingHeaders = Object.values(mapping).filter((h) => !file.header.includes(h));
    if (required.some((c) => mapping[c] === undefined) || missingHeaders.length > 0) {
      throw new AppError(400, 'csv_invalid', 'The column mapping is not valid', {
        header: file.header,
        missingHeaders,
        required,
      });
    }
    if (file.records.length > EXPENSE_IMPORT_MAX_ROWS) {
      throw new AppError(400, 'csv_invalid', `At most ${String(EXPENSE_IMPORT_MAX_ROWS)} rows`, {
        maxRows: EXPENSE_IMPORT_MAX_ROWS,
      });
    }

    const [categories, departments, vendors, baseCurrency, startMonth] = await Promise.all([
      this.plans.categories(),
      this.plans.departments(),
      this.repo.vendors(),
      this.settings.get('budget.baseCurrency'),
      this.settings.get('budget.fiscalYearStartMonth'),
    ]);
    // Later keys win: a code equal to another row's name points at the code's row.
    const index = (entries: [string | null, string][]) =>
      new Map(entries.flatMap(([key, id]) => (key ? [[key.toLowerCase(), id] as const] : [])));
    const live = categories.filter((c) => c.isActive && !c.deleted);
    const categoryMap = index([
      ...live.map((c): [string, string] => [c.name, c.id]),
      ...live.map((c): [string, string] => [c.code, c.id]),
    ]);
    const departmentMap = index([
      ...departments.map((d): [string, string] => [d.name, d.id]),
      ...departments.map((d): [string | null, string] => [d.code, d.id]),
      ...departments.map((d): [string | null, string] => [d.costCentreCode, d.id]),
    ]);
    const liveVendors = vendors.filter((v) => !v.deleted);
    const vendorMap = index([
      ...liveVendors.map((v): [string, string] => [v.name, v.id]),
      ...liveVendors.map((v): [string | null, string] => [v.taxId, v.id]),
    ]);
    const vendorName = new Map(vendors.map((v) => [v.id, v.name]));
    const linesByYear = new Map<number, LineWithCurrent[]>();

    const cell = (values: Record<string, string>, column: ExpenseImportColumn) => {
      const header = mapping[column];
      return header === undefined ? '' : (values[header] ?? '').trim();
    };
    const existing = await this.repo.byInvoiceNos(
      file.records.map((r) => cell(r.values, 'invoiceNo')).filter((i) => i !== ''),
    );
    const seen = new Set(
      existing.flatMap((e) => dupKey(e.vendorId, e.vendorName, e.invoiceNo) ?? []),
    );

    const planned: {
      line: number;
      issues: { code: ExpenseImportIssue; column: string }[];
      data: ExpenseData | null;
      duplicate: boolean;
    }[] = [];
    for (const { line, values } of file.records) {
      const issues: { code: ExpenseImportIssue; column: string }[] = [];
      const text = (column: ExpenseImportColumn, max: number) => {
        const value = cell(values, column);
        if (value.length > max) issues.push({ code: 'too_long', column });
        return value === '' ? null : value;
      };
      const amount = (column: ExpenseImportColumn, required: boolean): string => {
        const value = cell(values, column).replace(/,/g, '');
        if (value === '' && !required) return '0.00';
        if (!MONEY_PATTERN.test(value)) {
          issues.push({ code: 'amount_invalid', column });
          return '0.00';
        }
        return fromCents(toCents(value));
      };
      const lookup = (
        column: ExpenseImportColumn,
        map: Map<string, string>,
        code: ExpenseImportIssue,
      ) => {
        const found = map.get(cell(values, column).toLowerCase());
        if (!found) issues.push({ code, column });
        return found ?? '';
      };

      const date = parseImportDate(cell(values, 'expenseDate'));
      if (!date) issues.push({ code: 'date_invalid', column: 'expenseDate' });
      const description = text('description', 450);
      if (!description) issues.push({ code: 'description_missing', column: 'description' });
      const categoryId = lookup('category', categoryMap, 'category_unknown');
      const departmentId = lookup('department', departmentMap, 'department_unknown');
      const vendorCell = text('vendor', 200);
      const vendorId = vendorCell ? (vendorMap.get(vendorCell.toLowerCase()) ?? null) : null;
      const invoiceNo = text('invoiceNo', 100);
      const poNo = text('poNo', 100);
      const amountNet = amount('amountNet', true);
      const vatAmount = amount('vatAmount', false);
      const whtAmount = amount('whtAmount', false);
      const currency = cell(values, 'currency').toUpperCase() || baseCurrency;
      if (!/^[A-Z]{3}$/.test(currency))
        issues.push({ code: 'currency_invalid', column: 'currency' });
      let fxRate = cell(values, 'fxRate') || '1';
      if (currency === baseCurrency) fxRate = '1';
      else if (!FX_PATTERN.test(fxRate) || Number(fxRate) <= 0) {
        issues.push({ code: 'fx_invalid', column: 'fxRate' });
        fxRate = '1';
      }

      if (issues.length > 0 || !date || !description) {
        planned.push({ line, issues, data: null, duplicate: false });
        continue;
      }
      const posting = fiscalPeriodOf(new Date(`${date}T00:00:00Z`), startMonth);
      let lines = linesByYear.get(posting.fiscalYear);
      if (!lines) {
        lines = await this.activeLines(posting.fiscalYear);
        linesByYear.set(posting.fiscalYear, lines);
      }
      const fits = lines.filter(
        (l) => l.categoryId === categoryId && l.departmentId === departmentId,
      );
      const data: ExpenseData = {
        expenseDate: new Date(`${date}T00:00:00Z`),
        ...posting,
        vendorId,
        vendorName: vendorId ? (vendorName.get(vendorId) ?? vendorCell) : vendorCell,
        invoiceNo,
        poNo,
        description,
        categoryId,
        departmentId,
        budgetLineId: fits.length === 1 ? (fits[0]?.id ?? null) : null,
        amountNet,
        vatAmount,
        whtAmount,
        currency,
        fxRate,
        amountBase: fromCents(toBaseCents(toCents(amountNet), fxRate)),
        ticketId: null,
        assetId: null,
        recurringCostId: null,
      };
      const key = dupKey(data.vendorId, data.vendorName, data.invoiceNo);
      const duplicate = key !== null && seen.has(key);
      if (key) seen.add(key);
      if (duplicate) issues.push({ code: 'duplicate', column: 'invoiceNo' });
      planned.push({ line, issues, data, duplicate });
    }

    const errors = planned.filter((r) => !r.duplicate && r.issues.length > 0).length;
    const creates = planned.flatMap((r) => (!r.duplicate && r.data ? [r.data] : []));
    const applied = errors === 0 && !input.dryRun && creates.length > 0;
    if (applied) {
      const importId = await this.repo.createImport(
        {
          fileName: input.fileName,
          mapping: JSON.stringify(mapping),
          rowCount: planned.length,
          skippedCount: planned.length - creates.length,
          importedById: actor.id,
        },
        creates.map((e) => ({ ...e, createdById: actor.id })),
      );
      await this.audit.record({
        action: 'budget.expenses.imported',
        actorId: actor.id,
        actorIp: actor.ip,
        entity: 'ExpenseImport',
        entityId: importId,
        details: {
          fileName: input.fileName,
          rows: planned.length,
          created: creates.length,
          skipped: planned.length - creates.length,
        },
      });
    }
    return {
      dryRun: input.dryRun,
      applied,
      header: file.header,
      mapping,
      totals: {
        create: creates.length,
        skip: planned.filter((r) => r.duplicate).length,
        error: errors,
      },
      rows: planned.map((r) => ({
        line: r.line,
        action: r.duplicate ? 'skip' : r.issues.length > 0 ? 'error' : 'create',
        amountBase: r.data?.amountBase ?? null,
        budgetLineId: r.data?.budgetLineId ?? null,
        issues: r.issues,
      })),
    };
  }

  // --- helpers ---

  private async expense(id: string): Promise<ExpenseRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private activeLines(fiscalYear: number): Promise<LineWithCurrent[]> {
    return this.ledger.activeLines(fiscalYear);
  }

  private async checkFiles(ids: readonly string[], uploaderId: string): Promise<void> {
    if (!(await this.files.ownsPending(ids, uploaderId))) {
      throw new UnknownReferenceError('attachmentIds');
    }
  }

  /**
   * Checks references and works out the stored values. An edited expense may keep a category or
   * vendor that became inactive.
   */
  private async resolve(input: Update, before: ExpenseRow | null): Promise<ExpenseData> {
    const category = (await this.plans.categories()).find((c) => c.id === input.categoryId);
    if (
      !category ||
      category.deleted ||
      (!category.isActive && before?.categoryId !== category.id)
    ) {
      throw new UnknownReferenceError('categoryId');
    }
    if (!(await this.plans.departments()).some((d) => d.id === input.departmentId)) {
      throw new UnknownReferenceError('departmentId');
    }
    let vendorName = input.vendorName;
    if (input.vendorId) {
      const vendor = (await this.repo.vendors()).find((v) => v.id === input.vendorId);
      if (!vendor || vendor.deleted || (!vendor.isActive && before?.vendorId !== vendor.id)) {
        throw new UnknownReferenceError('vendorId');
      }
      vendorName = vendor.name;
    }
    if (input.ticketId && !(await this.repo.ticketExists(input.ticketId))) {
      throw new UnknownReferenceError('ticketId');
    }
    if (input.assetId && !(await this.repo.assetExists(input.assetId))) {
      throw new UnknownReferenceError('assetId');
    }
    if (
      input.recurringCostId &&
      input.recurringCostId !== before?.recurringCostId &&
      !(await this.repo.recurringCostExists(input.recurringCostId))
    ) {
      throw new UnknownReferenceError('recurringCostId');
    }

    const expenseDate = new Date(`${input.expenseDate}T00:00:00Z`);
    const posting =
      input.fiscalYear !== null && input.period !== null
        ? { fiscalYear: input.fiscalYear, period: input.period }
        : fiscalPeriodOf(expenseDate, await this.settings.get('budget.fiscalYearStartMonth'));
    if (
      input.budgetLineId &&
      !(await this.activeLines(posting.fiscalYear)).some(
        (l) =>
          l.id === input.budgetLineId &&
          l.categoryId === input.categoryId &&
          l.departmentId === input.departmentId,
      )
    ) {
      throw new UnknownReferenceError('budgetLineId');
    }

    const baseCurrency = await this.settings.get('budget.baseCurrency');
    const currency = input.currency || baseCurrency;
    const fxRate = currency === baseCurrency ? '1' : input.fxRate;
    const key = dupKey(input.vendorId, vendorName, input.invoiceNo);
    if (key) {
      const clash = (await this.repo.byInvoiceNos([input.invoiceNo ?? ''])).some(
        (e) => e.id !== before?.id && dupKey(e.vendorId, e.vendorName, e.invoiceNo) === key,
      );
      if (clash) {
        throw new ConflictError('expense_duplicate', 'This vendor invoice is already recorded');
      }
    }
    return {
      expenseDate,
      ...posting,
      vendorId: input.vendorId,
      vendorName,
      invoiceNo: input.invoiceNo,
      poNo: input.poNo,
      description: input.description,
      categoryId: input.categoryId,
      departmentId: input.departmentId,
      budgetLineId: input.budgetLineId,
      amountNet: input.amountNet,
      vatAmount: input.vatAmount,
      whtAmount: input.whtAmount,
      currency,
      fxRate,
      amountBase: fromCents(toBaseCents(toCents(input.amountNet), fxRate)),
      ticketId: input.ticketId,
      assetId: input.assetId,
      recurringCostId: input.recurringCostId,
    };
  }

  private async views(rows: readonly ExpenseRow[]): Promise<Expense[]> {
    const [departments, tickets, assets, users] = await Promise.all([
      this.plans.departmentInfo(rows.map((r) => r.departmentId)),
      this.repo.ticketNumbers(rows.map((r) => r.ticketId)),
      this.repo.assetTags(rows.map((r) => r.assetId)),
      this.plans.userNames(rows.map((r) => r.createdById)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      expenseDate: r.expenseDate.toISOString().slice(0, 10),
      fiscalYear: r.fiscalYear,
      period: r.period,
      vendorId: r.vendorId,
      vendorName: r.vendorName,
      invoiceNo: r.invoiceNo,
      poNo: r.poNo,
      description: r.description,
      categoryId: r.categoryId,
      categoryCode: r.categoryCode,
      categoryName: r.categoryName,
      departmentId: r.departmentId,
      departmentName: departments.get(r.departmentId)?.name ?? '',
      costCentreCode: departments.get(r.departmentId)?.costCentreCode ?? null,
      budgetLineId: r.budgetLineId,
      amountNet: r.amountNet,
      vatAmount: r.vatAmount,
      whtAmount: r.whtAmount,
      currency: r.currency,
      fxRate: r.fxRate,
      amountBase: r.amountBase,
      status: r.status,
      voidReason: r.voidReason,
      ticketId: r.ticketId,
      ticketNumber: r.ticketId ? (tickets.get(r.ticketId) ?? null) : null,
      assetId: r.assetId,
      assetTag: r.assetId ? (assets.get(r.assetId) ?? null) : null,
      recurringCostId: r.recurringCostId,
      createdBy: r.createdById
        ? { id: r.createdById, displayName: users.get(r.createdById) ?? '' }
        : null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private record(
    actor: AuditActor,
    action: string,
    id: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Expense',
      entityId: id,
      details,
    });
  }
}

const statusError = (message: string) => new ConflictError('expense_status', message);
