import {
  BUDGET_IMPORT_COLUMNS,
  BUDGET_IMPORT_MAX_ROWS,
  BUDGET_IMPORT_PERIOD_COLUMNS,
  CsvError,
  fromCents,
  MONEY_PATTERN,
  parseCsvRecords,
  spreadEvenly,
  toCents,
  type budgetImportRequestSchema,
  type BudgetImportColumn,
  type BudgetImportIssue,
  type BudgetImportResult,
  type budgetLineInputSchema,
  type BudgetPlanDetail,
  type budgetPlanCreateSchema,
  type BudgetPlanStatus,
  type BudgetPlanSummary,
  type budgetPlanUpdateSchema,
  type budgetTransferInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import { readXlsxRecords, type SheetRecords } from '../access/sheet.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type {
  BudgetPlanRepository,
  LineData,
  LineRow,
  PlanRow,
  TransferRow,
} from './plans-repo.ts';

type LineInput = z.infer<typeof budgetLineInputSchema>;
type ImportInput = z.infer<typeof budgetImportRequestSchema>;

const statusError = (message: string) => new ConflictError('budget_status', message);

/**
 * Current amount per period of each line: planned, plus approved transfers in, minus approved
 * transfers out (docs/12 §3.1). Pure.
 */
export function currentPeriodCents(
  lines: readonly LineRow[],
  transfers: readonly TransferRow[],
): Map<string, number[]> {
  const out = new Map(lines.map((l) => [l.id, l.periods.map(toCents)]));
  for (const t of transfers) {
    if (t.status !== 'APPROVED') continue;
    const from = out.get(t.fromLineId);
    const to = out.get(t.toLineId);
    if (from) from[t.period - 1] = (from[t.period - 1] ?? 0) - toCents(t.amount);
    if (to) to[t.period - 1] = (to[t.period - 1] ?? 0) + toCents(t.amount);
  }
  return out;
}

/**
 * Budget plans (docs/12 §3.1): DRAFT → SUBMITTED → APPROVED → LOCKED, new versions from the
 * active plan, copy from last year, lines with monthly phasing, transfers and line import.
 * Lines change only in DRAFT; transfers only on the active APPROVED plan.
 */
export class BudgetPlanService {
  private readonly repo: BudgetPlanRepository;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly now: () => Date;

  constructor(options: {
    repo: BudgetPlanRepository;
    audit: AuditService;
    settings: SettingsService;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.settings = options.settings;
    this.now = options.now ?? (() => new Date());
  }

  // --- plans ---

  async list(fiscalYear?: number): Promise<BudgetPlanSummary[]> {
    const plans = await this.repo.listPlans(fiscalYear);
    const active = new Set(
      (
        await Promise.all(
          [...new Set(plans.map((p) => p.fiscalYear))].map((fy) => this.repo.activePlanId(fy)),
        )
      ).filter((id) => id !== null),
    );
    return plans.map((p) => summary(p, active.has(p.id)));
  }

  async get(id: string): Promise<BudgetPlanDetail> {
    const plan = await this.plan(id);
    const [lines, transfers, activeId] = await Promise.all([
      this.repo.lines(id),
      this.repo.transfers(id),
      this.repo.activePlanId(plan.fiscalYear),
    ]);
    const current = currentPeriodCents(lines, transfers);
    const [departments, users, systems, categories] = await Promise.all([
      this.repo.departmentInfo(lines.map((l) => l.departmentId)),
      this.repo.userNames([
        plan.approvedById,
        ...lines.map((l) => l.ownerUserId),
        ...transfers.flatMap((t) => [t.requestedById, t.approvedById]),
      ]),
      this.repo.systemNames(lines.map((l) => l.systemId)),
      this.repo.categories(),
    ]);
    const category = new Map(categories.map((c) => [c.id, c]));
    const person = (userId: string | null) =>
      userId ? { id: userId, displayName: users.get(userId) ?? '' } : null;
    return {
      ...summary(plan, plan.id === activeId),
      fiscalYearStartMonth: await this.settings.get('budget.fiscalYearStartMonth'),
      notes: plan.notes,
      approvedBy: person(plan.approvedById),
      lines: lines.map((l) => {
        const periods = current.get(l.id) ?? [];
        return {
          id: l.id,
          categoryId: l.categoryId,
          categoryCode: category.get(l.categoryId)?.code ?? '',
          categoryName: category.get(l.categoryId)?.name ?? '',
          departmentId: l.departmentId,
          departmentName: departments.get(l.departmentId)?.name ?? '',
          costCentreCode: departments.get(l.departmentId)?.costCentreCode ?? null,
          description: l.description,
          annualAmount: l.annualAmount,
          periods: l.periods,
          currentAmount: fromCents(periods.reduce((a, b) => a + b, 0)),
          currentPeriods: periods.map(fromCents),
          owner: person(l.ownerUserId),
          systemId: l.systemId,
          systemName: l.systemId ? (systems.get(l.systemId) ?? null) : null,
          notes: l.notes,
        };
      }),
      transfers: transfers.map((t) => ({
        id: t.id,
        fromLineId: t.fromLineId,
        toLineId: t.toLineId,
        period: t.period,
        amount: t.amount,
        reason: t.reason,
        status: t.status,
        requestedBy: person(t.requestedById),
        decidedBy: person(t.approvedById),
        decidedAt: t.approvedAt?.toISOString() ?? null,
        createdAt: t.createdAt.toISOString(),
      })),
    };
  }

  /** One open (DRAFT or SUBMITTED) plan per year at a time. */
  async create(
    input: z.infer<typeof budgetPlanCreateSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    if (await this.repo.openPlanExists(input.fiscalYear)) {
      throw new ConflictError('budget_draft_exists', 'The year already has an open plan');
    }
    let lines: LineData[] = [];
    if (input.source !== 'EMPTY') {
      const sourceYear = input.source === 'ACTIVE' ? input.fiscalYear : input.fiscalYear - 1;
      const sourceId = await this.repo.activePlanId(sourceYear);
      if (!sourceId) throw new ConflictError('budget_source_missing', 'No approved plan to copy');
      const amounts = input.source === 'ACTIVE' || input.copyAmounts;
      const live = new Set(
        (await this.repo.categories()).filter((c) => !c.deleted).map((c) => c.id),
      );
      const sourceLines = await this.repo.lines(sourceId);
      const current = currentPeriodCents(sourceLines, await this.repo.transfers(sourceId));
      lines = sourceLines
        .filter((l) => live.has(l.categoryId))
        .map((l) => {
          const cents = amounts ? (current.get(l.id) ?? []) : Array.from({ length: 12 }, () => 0);
          return {
            categoryId: l.categoryId,
            departmentId: l.departmentId,
            description: l.description,
            ownerUserId: l.ownerUserId,
            systemId: l.systemId,
            notes: l.notes,
            annualAmount: fromCents(cents.reduce((a, b) => a + b, 0)),
            periods: cents.map(fromCents),
          };
        });
    }
    const id = await this.repo.createPlan(
      { fiscalYear: input.fiscalYear, name: input.name, notes: input.notes, createdById: actor.id },
      lines,
    );
    await this.record(actor, 'budget.plan.created', id, {
      fiscalYear: input.fiscalYear,
      name: input.name,
      source: input.source,
      lines: lines.length,
    });
    return { id };
  }

  async update(
    id: string,
    input: z.infer<typeof budgetPlanUpdateSchema>,
    actor: AuditActor,
  ): Promise<void> {
    await this.plan(id, ['DRAFT']);
    await this.repo.updatePlan(id, input);
    await this.record(actor, 'budget.plan.updated', id, { ...input });
  }

  async remove(id: string, actor: AuditActor): Promise<void> {
    const plan = await this.plan(id, ['DRAFT']);
    await this.repo.deletePlan(id, this.now());
    await this.record(actor, 'budget.plan.deleted', id, { fiscalYear: plan.fiscalYear });
  }

  async submit(id: string, actor: AuditActor): Promise<void> {
    await this.plan(id, ['DRAFT']);
    await this.repo.updatePlan(id, { status: 'SUBMITTED' });
    await this.record(actor, 'budget.plan.submitted', id, {});
  }

  /** SUBMITTED back to DRAFT (sent back for changes). */
  async returnToDraft(id: string, actor: AuditActor): Promise<void> {
    await this.plan(id, ['SUBMITTED']);
    await this.repo.updatePlan(id, { status: 'DRAFT' });
    await this.record(actor, 'budget.plan.returned', id, {});
  }

  /** The approved plan becomes the year's active version. */
  async approve(id: string, actor: AuditActor): Promise<void> {
    await this.plan(id, ['SUBMITTED']);
    await this.repo.updatePlan(id, {
      status: 'APPROVED',
      approvedById: actor.id,
      approvedAt: this.now(),
    });
    await this.record(actor, 'budget.plan.approved', id, {});
  }

  /** Year end: every approved version of the year is locked. */
  async lockYear(id: string, actor: AuditActor): Promise<void> {
    const plan = await this.plan(id, ['APPROVED']);
    await this.repo.lockYear(plan.fiscalYear, this.now());
    await this.record(actor, 'budget.plan.locked', id, { fiscalYear: plan.fiscalYear });
  }

  // --- lines ---

  async addLine(planId: string, input: LineInput, actor: AuditActor): Promise<{ id: string }> {
    await this.plan(planId, ['DRAFT']);
    const data = await this.lineData(input, null);
    const [id = ''] = await this.repo.createLines(planId, [data]);
    await this.recordLine(actor, 'budget.line.created', id, { planId, ...data });
    return { id };
  }

  async updateLine(id: string, input: LineInput, actor: AuditActor): Promise<void> {
    const before = await this.line(id);
    await this.plan(before.planId, ['DRAFT']);
    const data = await this.lineData(input, before);
    await this.repo.updateLine(id, data);
    await this.recordLine(actor, 'budget.line.updated', id, { planId: before.planId, ...data });
  }

  async removeLine(id: string, actor: AuditActor): Promise<void> {
    const line = await this.line(id);
    await this.plan(line.planId, ['DRAFT']);
    await this.repo.deleteLine(id, this.now());
    await this.recordLine(actor, 'budget.line.deleted', id, { planId: line.planId });
  }

  // --- transfers ---

  async requestTransfer(
    planId: string,
    input: z.infer<typeof budgetTransferInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    await this.activeApproved(planId);
    const lines = await this.repo.lines(planId);
    for (const key of ['fromLineId', 'toLineId'] as const) {
      if (!lines.some((l) => l.id === input[key])) throw new UnknownReferenceError(key);
    }
    await this.checkAvailable(planId, lines, input, null);
    const id = await this.repo.createTransfer({ planId, ...input, requestedById: actor.id });
    await this.record(actor, 'budget.transfer.requested', planId, { transferId: id, ...input });
    return { id };
  }

  async decideTransfer(id: string, approve: boolean, actor: AuditActor): Promise<void> {
    const transfer = await this.repo.findTransfer(id);
    if (!transfer) throw new NotFoundError();
    if (transfer.status !== 'PENDING') throw statusError('The transfer is already decided');
    if (approve) {
      await this.activeApproved(transfer.planId);
      await this.checkAvailable(
        transfer.planId,
        await this.repo.lines(transfer.planId),
        transfer,
        id,
      );
    }
    await this.repo.decideTransfer(id, approve ? 'APPROVED' : 'REJECTED', actor.id, this.now());
    await this.record(
      actor,
      approve ? 'budget.transfer.approved' : 'budget.transfer.rejected',
      transfer.planId,
      { transferId: id },
    );
  }

  /** The source line keeps enough in that period, counting other pending transfers out of it. */
  private async checkAvailable(
    planId: string,
    lines: readonly LineRow[],
    transfer: { fromLineId: string; period: number; amount: string },
    exceptId: string | null,
  ): Promise<void> {
    const transfers = await this.repo.transfers(planId);
    const current = currentPeriodCents(lines, transfers);
    const pendingOut = transfers
      .filter(
        (t) =>
          t.status === 'PENDING' &&
          t.id !== exceptId &&
          t.fromLineId === transfer.fromLineId &&
          t.period === transfer.period,
      )
      .reduce((sum, t) => sum + toCents(t.amount), 0);
    const left = (current.get(transfer.fromLineId)?.[transfer.period - 1] ?? 0) - pendingOut;
    if (toCents(transfer.amount) > left) {
      throw new AppError(409, 'budget_transfer_exceeds', 'Not enough budget on the source line', {
        available: fromCents(Math.max(left, 0)),
      });
    }
  }

  // --- import ---

  async importLines(
    planId: string,
    input: ImportInput,
    actor: AuditActor,
  ): Promise<BudgetImportResult> {
    await this.plan(planId, ['DRAFT']);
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
    const mapping: Partial<Record<BudgetImportColumn, string>> =
      input.mapping ??
      Object.fromEntries(
        file.header
          .filter((h): h is BudgetImportColumn =>
            (BUDGET_IMPORT_COLUMNS as readonly string[]).includes(h),
          )
          .map((h) => [h, h]),
      );
    const missingHeaders = Object.values(mapping).filter((h) => !file.header.includes(h));
    if (
      mapping.category === undefined ||
      mapping.department === undefined ||
      missingHeaders.length > 0
    ) {
      throw new AppError(400, 'csv_invalid', 'The column mapping is not valid', {
        header: file.header,
        missingHeaders,
        required: ['category', 'department'],
      });
    }
    if (file.records.length > BUDGET_IMPORT_MAX_ROWS) {
      throw new AppError(400, 'csv_invalid', `At most ${String(BUDGET_IMPORT_MAX_ROWS)} rows`, {
        maxRows: BUDGET_IMPORT_MAX_ROWS,
      });
    }

    const [categories, departments, systems] = await Promise.all([
      this.repo.categories(),
      this.repo.departments(),
      this.repo.systems(),
    ]);
    const cell = (values: Record<string, string>, column: BudgetImportColumn) => {
      const header = mapping[column];
      return header === undefined ? '' : (values[header] ?? '').trim();
    };
    const users = await this.repo.usersByEmails(
      file.records.map((r) => cell(r.values, 'owner').toLowerCase()).filter((e) => e !== ''),
    );
    // Later keys win: a code equal to another row's name points at the code's row.
    const index = (entries: [string | null, string][]) =>
      new Map(entries.flatMap(([key, id]) => (key ? [[key.toLowerCase(), id] as const] : [])));
    const liveCategories = categories.filter((c) => c.isActive && !c.deleted);
    const categoryMap = index([
      ...liveCategories.map((c): [string, string] => [c.name, c.id]),
      ...liveCategories.map((c): [string, string] => [c.code, c.id]),
    ]);
    const departmentMap = index([
      ...departments.map((d): [string, string] => [d.name, d.id]),
      ...departments.map((d): [string | null, string] => [d.code, d.id]),
      ...departments.map((d): [string | null, string] => [d.costCentreCode, d.id]),
    ]);
    const systemMap = index([
      ...systems.map((s): [string, string] => [s.name, s.id]),
      ...systems.map((s): [string, string] => [s.code, s.id]),
    ]);

    const planned = file.records.map(({ line, values }) => {
      const issues: { code: BudgetImportIssue; column: string }[] = [];
      const lookup = (
        column: BudgetImportColumn,
        map: Map<string, string>,
        code: BudgetImportIssue,
      ) => {
        const value = cell(values, column);
        if (value === '') return null;
        const found = map.get(value.toLowerCase());
        if (!found) issues.push({ code, column });
        return found ?? null;
      };
      const text = (column: BudgetImportColumn, max: number) => {
        const value = cell(values, column);
        if (value.length > max) issues.push({ code: 'too_long', column });
        return value === '' ? null : value;
      };
      const amount = (column: BudgetImportColumn): number | null => {
        const value = cell(values, column).replace(/,/g, '');
        if (value === '') return null;
        if (!MONEY_PATTERN.test(value)) {
          issues.push({ code: 'amount_invalid', column });
          return null;
        }
        return toCents(value);
      };
      const categoryId = lookup('category', categoryMap, 'category_unknown');
      if (cell(values, 'category') === '')
        issues.push({ code: 'category_unknown', column: 'category' });
      const departmentId = lookup('department', departmentMap, 'department_unknown');
      if (cell(values, 'department') === '') {
        issues.push({ code: 'department_unknown', column: 'department' });
      }
      const ownerEmail = cell(values, 'owner').toLowerCase();
      const ownerUserId = ownerEmail === '' ? null : (users.get(ownerEmail) ?? null);
      if (ownerEmail !== '' && !ownerUserId)
        issues.push({ code: 'owner_unknown', column: 'owner' });
      const systemId = lookup('system', systemMap, 'system_unknown');

      const annual = amount('annualAmount');
      const periodCells = BUDGET_IMPORT_PERIOD_COLUMNS.map((c) => amount(c));
      const anyPeriod = periodCells.some((p) => p !== null);
      let periods: number[];
      if (anyPeriod) {
        periods = periodCells.map((p) => p ?? 0);
        const sum = periods.reduce((a, b) => a + b, 0);
        if (annual !== null && annual !== sum) {
          issues.push({ code: 'periods_mismatch', column: 'annualAmount' });
        }
      } else {
        if (annual === null && !issues.some((i) => i.column === 'annualAmount')) {
          issues.push({ code: 'amount_invalid', column: 'annualAmount' });
        }
        periods = spreadEvenly(annual ?? 0);
      }
      const total = periods.reduce((a, b) => a + b, 0);
      const data: LineData = {
        categoryId: categoryId ?? '',
        departmentId: departmentId ?? '',
        description: text('description', 450),
        annualAmount: fromCents(total),
        periods: periods.map(fromCents),
        ownerUserId,
        systemId,
        notes: text('notes', 10_000),
      };
      return { line, issues, data };
    });

    const ok = planned.every((r) => r.issues.length === 0);
    const applied = ok && !input.dryRun && planned.length > 0;
    if (applied) {
      await this.repo.createLines(
        planId,
        planned.map((r) => r.data),
      );
      await this.record(actor, 'budget.lines.imported', planId, { rows: planned.length });
    }
    return {
      dryRun: input.dryRun,
      applied,
      header: file.header,
      mapping,
      rows: planned.map((r) => ({
        line: r.line,
        action: r.issues.length > 0 ? 'error' : 'create',
        annualAmount: r.issues.length > 0 ? null : r.data.annualAmount,
        issues: r.issues,
      })),
    };
  }

  // --- helpers ---

  private async plan(id: string, allowed?: readonly BudgetPlanStatus[]): Promise<PlanRow> {
    const plan = await this.repo.findPlan(id);
    if (!plan) throw new NotFoundError();
    if (allowed && !allowed.includes(plan.status)) {
      throw statusError(`Not allowed while the plan is ${plan.status}`);
    }
    return plan;
  }

  private async activeApproved(planId: string): Promise<PlanRow> {
    const plan = await this.plan(planId, ['APPROVED']);
    if ((await this.repo.activePlanId(plan.fiscalYear)) !== plan.id) {
      throw statusError('Transfers are made on the active plan of the year');
    }
    return plan;
  }

  private async line(id: string): Promise<LineRow> {
    const line = await this.repo.findLine(id);
    if (!line) throw new NotFoundError();
    return line;
  }

  /** New lines need an active category; an edited line may keep its now-inactive one. */
  private async lineData(input: LineInput, before: LineRow | null): Promise<LineData> {
    const category = (await this.repo.categories()).find((c) => c.id === input.categoryId);
    if (
      !category ||
      category.deleted ||
      (!category.isActive && before?.categoryId !== category.id)
    ) {
      throw new UnknownReferenceError('categoryId');
    }
    if (!(await this.repo.departments()).some((d) => d.id === input.departmentId)) {
      throw new UnknownReferenceError('departmentId');
    }
    if (
      input.ownerUserId &&
      input.ownerUserId !== before?.ownerUserId &&
      !(await this.repo.activeUserExists(input.ownerUserId))
    ) {
      throw new UnknownReferenceError('ownerUserId');
    }
    if (input.systemId && !(await this.repo.systems()).some((s) => s.id === input.systemId)) {
      throw new UnknownReferenceError('systemId');
    }
    return {
      categoryId: input.categoryId,
      departmentId: input.departmentId,
      description: input.description,
      annualAmount: input.annualAmount,
      periods: input.periods ?? spreadEvenly(toCents(input.annualAmount)).map(fromCents),
      ownerUserId: input.ownerUserId,
      systemId: input.systemId,
      notes: input.notes,
    };
  }

  private record(
    actor: AuditActor,
    action: string,
    planId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'BudgetPlan',
      entityId: planId,
      details,
    });
  }

  private recordLine(
    actor: AuditActor,
    action: string,
    lineId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'BudgetLine',
      entityId: lineId,
      details,
    });
  }
}

function summary(plan: PlanRow, isActive: boolean): BudgetPlanSummary {
  return {
    id: plan.id,
    fiscalYear: plan.fiscalYear,
    version: plan.version,
    name: plan.name,
    status: plan.status,
    isActive,
    totalAmount: fromCents(plan.lineAmounts.reduce((sum, a) => sum + toCents(a), 0)),
    lineCount: plan.lineAmounts.length,
    approvedAt: plan.approvedAt?.toISOString() ?? null,
    lockedAt: plan.lockedAt?.toISOString() ?? null,
    createdAt: plan.createdAt.toISOString(),
  };
}
