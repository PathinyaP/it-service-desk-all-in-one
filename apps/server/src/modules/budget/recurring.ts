import {
  chargeInMonth,
  fiscalPeriodOf,
  fromCents,
  renewalAfter,
  toBaseCents,
  toCents,
  type RecurringCost,
  type RecurringCostStatus,
  type recurringCostInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { NotFoundError, UnknownReferenceError } from '../../core/errors.ts';
import type { EventBus } from '../../core/events/bus.ts';
import type { JobRunner } from '../../core/jobs/runner.ts';
import type { Scheduler } from '../../core/jobs/scheduler.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { FollowUpTickets } from '../access/reviews.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { Principal } from '../rbac/principal.ts';
import type { ExpenseRepository } from './expenses-repo.ts';
import type { BudgetLedger } from './ledger.ts';
import type { BudgetPlanRepository } from './plans-repo.ts';
import type { RecurringCostRepository, RecurringData, RecurringRow } from './recurring-repo.ts';

type Input = z.infer<typeof recurringCostInputSchema>;

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    /** A recurring cost's notice period started (docs/12 §3.4); notifies the owner (module notify). */
    'budget.renewal_due': {
      recurringCostId: string;
      name: string;
      /** `yyyy-mm-dd`. */
      renewalDate: string;
      ownerUserId: string | null;
      amount: string;
      currency: string;
      ticketId: string | null;
    };
  }
}

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'budget.renewals': Record<string, never>;
  }
}

const ENTITY = 'RecurringCost';
const DAY = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);
const daysBefore = (date: string, days: number) =>
  day(new Date(new Date(`${date}T00:00:00Z`).getTime() - days * DAY));
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/**
 * Recurring costs and renewals (docs/12 §3.4). A daily job ends costs past their end date or
 * their renewal date after notice was given, moves auto-renewing ones by whole terms, emits
 * `budget.renewal_due` once per renewal date when the notice period starts (with a ticket for the
 * owner when `budget.renewalTickets` is on) and, with `budget.recurringDrafts`, creates a DRAFT
 * expense for each charge in its month.
 */
export class RecurringCostService {
  private readonly repo: RecurringCostRepository;
  private readonly plans: BudgetPlanRepository;
  private readonly expenses: ExpenseRepository;
  private readonly ledger: BudgetLedger;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly bus: EventBus;
  private readonly tickets: FollowUpTickets;
  private readonly now: () => Date;

  constructor(options: {
    repo: RecurringCostRepository;
    plans: BudgetPlanRepository;
    expenses: ExpenseRepository;
    ledger: BudgetLedger;
    audit: AuditService;
    settings: SettingsService;
    bus: EventBus;
    tickets: FollowUpTickets;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.plans = options.plans;
    this.expenses = options.expenses;
    this.ledger = options.ledger;
    this.audit = options.audit;
    this.settings = options.settings;
    this.bus = options.bus;
    this.tickets = options.tickets;
    this.now = options.now ?? (() => new Date());
  }

  async list(status?: RecurringCostStatus): Promise<RecurringCost[]> {
    return this.views(await this.repo.list(status));
  }

  async create(input: Input, actor: AuditActor): Promise<{ id: string }> {
    const data = await this.resolve(input, null);
    const id = await this.repo.create(data);
    await this.record(actor, 'budget.recurring.created', id, { ...data });
    return { id };
  }

  async update(id: string, input: Input, actor: AuditActor): Promise<void> {
    const data = await this.resolve(input, await this.cost(id));
    await this.repo.update(id, data);
    await this.record(actor, 'budget.recurring.updated', id, { ...data });
  }

  /** Soft delete; expenses keep their link. */
  async remove(id: string, actor: AuditActor): Promise<void> {
    const before = await this.cost(id);
    await this.repo.remove(id);
    await this.record(actor, 'budget.recurring.deleted', id, { name: before.name });
  }

  // --- the daily job ---

  async runDaily(): Promise<void> {
    const today = day(this.now());
    const [ticketsOn, draftsOn] = await Promise.all([
      this.settings.get('budget.renewalTickets'),
      this.settings.get('budget.recurringDrafts'),
    ]);
    for (const cost of await this.repo.running()) {
      const ended =
        (cost.endDate !== null && cost.endDate < today) ||
        (cost.status === 'NOTICE_GIVEN' && cost.nextRenewalDate <= today);
      if (ended) {
        await this.repo.update(cost.id, { status: 'ENDED' });
        await this.record(null, 'budget.recurring.ended', cost.id, { from: cost.status });
        continue;
      }
      if (cost.status === 'ACTIVE' && cost.autoRenew && cost.nextRenewalDate <= today) {
        const next = renewalAfter(cost.nextRenewalDate, cost.frequency, today);
        await this.repo.update(cost.id, { nextRenewalDate: next });
        await this.record(null, 'budget.recurring.renewed', cost.id, {
          from: cost.nextRenewalDate,
          to: next,
        });
        cost.nextRenewalDate = next;
      }
      if (
        cost.status === 'ACTIVE' &&
        cost.noticeSentFor !== cost.nextRenewalDate &&
        daysBefore(cost.nextRenewalDate, cost.noticeDays) <= today
      ) {
        await this.renewalDue(cost, ticketsOn);
      }
      if (draftsOn) await this.draftCharge(cost, today);
    }
  }

  private async renewalDue(cost: RecurringRow, ticketsOn: boolean): Promise<void> {
    let ticketId: string | null = null;
    if (ticketsOn && cost.ownerUserId) {
      try {
        ticketId = (
          await this.tickets.create(
            {
              type: 'SERVICE_REQUEST',
              title: `Renewal due: ${cost.name} on ${cost.nextRenewalDate}`.slice(0, 200),
              descriptionHtml: `<p>${escapeHtml(
                `${cost.name} renews on ${cost.nextRenewalDate} (${cost.amount} ${cost.currency}, ${cost.frequency.toLowerCase()}${cost.autoRenew ? ', renews automatically' : ''}). Renew, give notice or end it.`,
              )}</p>`,
              impact: 'LOW',
              urgency: 'LOW',
              categoryId: null,
              serviceId: null,
              locationId: null,
              requesterId: cost.ownerUserId,
              onBehalfOfId: null,
              teamId: null,
              assigneeId: null,
              attachmentIds: [],
            },
            new Principal(cost.ownerUserId, ['ticket.create'], []),
          )
        ).id;
      } catch (error) {
        // An inactive owner must not stop the notice for this or other costs.
        if (!(error instanceof UnknownReferenceError)) throw error;
      }
    }
    await this.repo.update(cost.id, { noticeSentFor: cost.nextRenewalDate });
    await this.record(null, 'budget.recurring.renewal_due', cost.id, {
      renewalDate: cost.nextRenewalDate,
      ticketId,
    });
    await this.bus.emit('budget.renewal_due', {
      recurringCostId: cost.id,
      name: cost.name,
      renewalDate: cost.nextRenewalDate,
      ownerUserId: cost.ownerUserId,
      amount: cost.amount,
      currency: cost.currency,
      ticketId,
    });
  }

  /** One DRAFT expense per charge, created in the charge's month (also when voided since). */
  private async draftCharge(cost: RecurringRow, today: string): Promise<void> {
    const charge = chargeInMonth(cost.startDate, cost.frequency, today, cost.endDate);
    if (!charge) return;
    const expenseDate = new Date(`${charge}T00:00:00Z`);
    if (await this.expenses.hasRecurringCharge(cost.id, expenseDate)) return;
    const posting = fiscalPeriodOf(
      expenseDate,
      await this.settings.get('budget.fiscalYearStartMonth'),
    );
    const fits = (await this.ledger.activeLines(posting.fiscalYear)).filter(
      (l) => l.categoryId === cost.categoryId && l.departmentId === cost.departmentId,
    );
    const id = await this.expenses.create({
      expenseDate,
      ...posting,
      vendorId: cost.vendorId,
      vendorName: cost.vendorName,
      invoiceNo: null,
      poNo: null,
      description: cost.name,
      categoryId: cost.categoryId,
      departmentId: cost.departmentId,
      budgetLineId: fits.length === 1 ? (fits[0]?.id ?? null) : null,
      amountNet: cost.amount,
      vatAmount: '0.00',
      whtAmount: '0.00',
      currency: cost.currency,
      fxRate: cost.fxRate,
      amountBase: fromCents(toBaseCents(toCents(cost.amount), cost.fxRate)),
      ticketId: null,
      assetId: cost.assetId,
      recurringCostId: cost.id,
      status: 'DRAFT',
      createdById: null,
    });
    await this.audit.record({
      action: 'budget.expense.created',
      actorId: null,
      entity: 'Expense',
      entityId: id,
      details: { recurringCostId: cost.id, expenseDate: charge, status: 'DRAFT' },
    });
  }

  // --- helpers ---

  private async cost(id: string): Promise<RecurringRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  /** Checks references like expenses do; an edit may keep an inactive category, vendor or owner. */
  private async resolve(input: Input, before: RecurringRow | null): Promise<RecurringData> {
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
      const vendor = (await this.expenses.vendors()).find((v) => v.id === input.vendorId);
      if (!vendor || vendor.deleted || (!vendor.isActive && before?.vendorId !== vendor.id)) {
        throw new UnknownReferenceError('vendorId');
      }
      vendorName = vendor.name;
    }
    if (input.systemId && !(await this.plans.systems()).some((s) => s.id === input.systemId)) {
      throw new UnknownReferenceError('systemId');
    }
    if (input.assetId && !(await this.expenses.assetExists(input.assetId))) {
      throw new UnknownReferenceError('assetId');
    }
    if (
      input.ownerUserId &&
      input.ownerUserId !== before?.ownerUserId &&
      !(await this.plans.activeUserExists(input.ownerUserId))
    ) {
      throw new UnknownReferenceError('ownerUserId');
    }
    const baseCurrency = await this.settings.get('budget.baseCurrency');
    const currency = input.currency || baseCurrency;
    return {
      name: input.name,
      vendorId: input.vendorId,
      vendorName,
      categoryId: input.categoryId,
      departmentId: input.departmentId,
      systemId: input.systemId,
      assetId: input.assetId,
      amount: input.amount,
      currency,
      fxRate: currency === baseCurrency ? '1' : input.fxRate,
      frequency: input.frequency,
      startDate: input.startDate,
      endDate: input.endDate,
      nextRenewalDate: input.nextRenewalDate,
      noticeDays: input.noticeDays,
      autoRenew: input.autoRenew,
      ownerUserId: input.ownerUserId,
      status: input.status,
      notes: input.notes,
    };
  }

  private async views(rows: readonly RecurringRow[]): Promise<RecurringCost[]> {
    const [departments, systems, assets, users] = await Promise.all([
      this.plans.departmentInfo(rows.map((r) => r.departmentId)),
      this.plans.systemNames(rows.map((r) => r.systemId)),
      this.expenses.assetTags(rows.map((r) => r.assetId)),
      this.plans.userNames(rows.map((r) => r.ownerUserId)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      vendorId: r.vendorId,
      vendorName: r.vendorName,
      categoryId: r.categoryId,
      categoryCode: r.categoryCode,
      categoryName: r.categoryName,
      departmentId: r.departmentId,
      departmentName: departments.get(r.departmentId)?.name ?? '',
      costCentreCode: departments.get(r.departmentId)?.costCentreCode ?? null,
      systemId: r.systemId,
      systemName: r.systemId ? (systems.get(r.systemId) ?? null) : null,
      assetId: r.assetId,
      assetTag: r.assetId ? (assets.get(r.assetId) ?? null) : null,
      amount: r.amount,
      currency: r.currency,
      fxRate: r.fxRate,
      amountBase: fromCents(toBaseCents(toCents(r.amount), r.fxRate)),
      frequency: r.frequency,
      startDate: r.startDate,
      endDate: r.endDate,
      nextRenewalDate: r.nextRenewalDate,
      noticeDays: r.noticeDays,
      autoRenew: r.autoRenew,
      owner: r.ownerUserId
        ? { id: r.ownerUserId, displayName: users.get(r.ownerUserId) ?? '' }
        : null,
      status: r.status,
      notes: r.notes,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private record(
    actor: AuditActor | null,
    action: string,
    id: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor?.id ?? null,
      actorIp: actor?.ip ?? null,
      entity: ENTITY,
      entityId: id,
      details,
    });
  }
}

export function registerRecurringJobs(
  runner: JobRunner,
  scheduler: Scheduler,
  service: RecurringCostService,
): void {
  runner.register('budget.renewals', () => service.runDaily());
  scheduler.every('budget.renewals', DAY, {});
}
