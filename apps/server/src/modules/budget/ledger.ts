import { toCents } from '@itdesk/shared';
import type { CommitmentRepository } from './commitments-repo.ts';
import type { ExpenseRepository } from './expenses-repo.ts';
import { currentPeriodCents } from './plans.ts';
import type { BudgetPlanRepository, LineRow } from './plans-repo.ts';

export type LineWithCurrent = LineRow & { currentCents: number };

/** Amounts of one line in cents. */
export interface LineUsage {
  current: number;
  actual: number;
  committed: number;
  /** current − actual − committed; may be negative. */
  available: number;
}

/**
 * Budget, actual and committed per line (docs/12 §1): current = planned + approved transfers,
 * actual = RECORDED expenses, committed = what OPEN commitments still hold (amount minus the
 * RECORDED expenses of their ticket, never below 0).
 */
export class BudgetLedger {
  private readonly plans: BudgetPlanRepository;
  private readonly expenses: ExpenseRepository;
  private readonly commitments: CommitmentRepository;

  constructor(options: {
    plans: BudgetPlanRepository;
    expenses: ExpenseRepository;
    commitments: CommitmentRepository;
  }) {
    this.plans = options.plans;
    this.expenses = options.expenses;
    this.commitments = options.commitments;
  }

  /** Lines of the year's active plan with their current annual amount. */
  async activeLines(fiscalYear: number): Promise<LineWithCurrent[]> {
    const planId = await this.plans.activePlanId(fiscalYear);
    return planId ? this.linesOf(planId) : [];
  }

  /** One line with its current amount (any plan); null when deleted. */
  async line(id: string): Promise<LineWithCurrent | null> {
    const line = await this.plans.findLine(id);
    if (!line) return null;
    return (await this.linesOf(line.planId)).find((l) => l.id === id) ?? null;
  }

  async usage(lines: readonly LineWithCurrent[]): Promise<Map<string, LineUsage>> {
    const ids = lines.map((l) => l.id);
    const [actuals, open] = await Promise.all([
      this.expenses.actuals(ids),
      this.commitments.openOn(ids),
    ]);
    const spent = await this.commitments.recordedByTicket(open.map((c) => c.ticketId));
    // Expenses of one ticket count once, against its commitments in order.
    const left = new Map([...spent].map(([ticket, amount]) => [ticket, toCents(amount)]));
    const committed = new Map<string, number>();
    for (const c of open) {
      const used = Math.min(left.get(c.ticketId) ?? 0, toCents(c.amountBase));
      left.set(c.ticketId, (left.get(c.ticketId) ?? 0) - used);
      const rest = toCents(c.amountBase) - used;
      committed.set(c.budgetLineId, (committed.get(c.budgetLineId) ?? 0) + rest);
    }
    return new Map(
      lines.map((l) => {
        const actual = toCents(actuals.get(l.id) ?? '0');
        const held = committed.get(l.id) ?? 0;
        return [
          l.id,
          {
            current: l.currentCents,
            actual,
            committed: held,
            available: l.currentCents - actual - held,
          },
        ];
      }),
    );
  }

  private async linesOf(planId: string): Promise<LineWithCurrent[]> {
    const [lines, transfers] = await Promise.all([
      this.plans.lines(planId),
      this.plans.transfers(planId),
    ]);
    const current = currentPeriodCents(lines, transfers);
    return lines.map((l) => ({
      ...l,
      currentCents: (current.get(l.id) ?? []).reduce((a, b) => a + b, 0),
    }));
  }
}
