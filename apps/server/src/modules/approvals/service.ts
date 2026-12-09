import {
  requestBudgetSchema,
  toCents,
  type Approval,
  type ApprovalChain,
  type approvalChainInputSchema,
  type ApprovalDetail,
  type approvalDecisionSchema,
  type ApprovalStatus,
  type ApprovalChannel,
  type ApproverType,
  type RequestBudget,
} from '@itdesk/shared';
import type { z } from 'zod';
import type { EventBus } from '../../core/events/bus.ts';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { Principal } from '../rbac/principal.ts';
import type { EventData } from '../tickets/repo.ts';
import './events.ts';
import { signApprovalLink, verifyApprovalLink } from './link.ts';
import type { ApprovalRepository, ApprovalRow, ChainRow, StepRow, TicketFacts } from './repo.ts';

type ChainInput = z.infer<typeof approvalChainInputSchema>;
type DecisionInput = z.infer<typeof approvalDecisionSchema>;

/** Budget facts of a request, plus who owns its budget line. */
export type BudgetFacts = RequestBudget & { lineOwnerId: string | null };

/** The budget check of catalogue requests (module budget, docs/12 §3.2). */
export interface ApprovalBudget {
  /** Runs the check when the request is made and keeps the result; null without a check. */
  check(ticketId: string): Promise<BudgetFacts | null>;
  /** The kept result with the line's amounts as they are now. */
  facts(ticketId: string): Promise<BudgetFacts | null>;
  /** The request needs no more approval: hold its money. */
  approved(ticketId: string): Promise<void>;
}

/** Order of the extra budget step: after every chain step (chains have at most 10). */
export const BUDGET_STEP_ORDER = 1000;

type FlowStep = Omit<StepRow, 'id' | 'approverType'> & {
  id: string | null;
  approverType: ApproverType | 'BUDGET';
};

const BUDGET_STEP: FlowStep = {
  id: null,
  sortOrder: BUDGET_STEP_ORDER,
  approverType: 'BUDGET',
  approverRef: null,
  rule: 'ANY',
  condition: null,
  conditionAmount: null,
};

/** Chain steps whose condition holds, then the budget step when ENFORCE finds it over budget. */
function flowOf(chain: ChainRow | null, budget: BudgetFacts | null): FlowStep[] {
  const cost = budget ? toCents(budget.estimatedCost) : 0;
  const steps: FlowStep[] = (chain?.isActive ? chain.steps : []).filter(
    (s) =>
      s.condition === null ||
      (s.condition === 'OVER_BUDGET'
        ? budget?.overBudget === true
        : budget !== null && cost > toCents(s.conditionAmount ?? '0')),
  );
  if (budget?.mode === 'ENFORCE' && budget.overBudget) steps.push(BUDGET_STEP);
  return steps;
}

const stepField = (order: number) =>
  order === BUDGET_STEP_ORDER ? 'budget' : `step${String(order)}`;

function parseSnapshot(text: string | null): RequestBudget | null {
  if (!text) return null;
  try {
    return requestBudgetSchema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

/** The part of the ticket service the approval flow needs. */
export interface ApprovalTickets {
  approvalMove(
    id: string,
    to: 'PENDING' | 'OPEN' | 'CANCELLED' | null,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void>;
  requireReadable(id: string, principal: Principal): Promise<unknown>;
}

/**
 * Approvals (FR-APR-1..3, docs/04-workflows.md §3). A catalogue request with a chain waits in
 * the `pending_approval` status; each step gets one `Approval` row per approver. A team step
 * passes on one approval (ANY) or all (ALL); any rejection cancels the request. After the last
 * step the request moves to OPEN. Decisions come from the portal or a signed link (ADR-009),
 * always by the signed-in approver.
 */
export class ApprovalService {
  private readonly repo: ApprovalRepository;
  private readonly audit: AuditService;
  private readonly settings: SettingsService;
  private readonly bus: EventBus;
  private readonly linkKey: Buffer;
  private readonly now: () => Date;
  private readonly tickets: ApprovalTickets;
  private budget: ApprovalBudget | null = null;

  /** Set by the budget module, which is built later. */
  useBudget(budget: ApprovalBudget): void {
    this.budget = budget;
  }

  constructor(options: {
    repo: ApprovalRepository;
    audit: AuditService;
    settings: SettingsService;
    bus: EventBus;
    tickets: ApprovalTickets;
    linkKey: Buffer;
    now?: () => Date;
  }) {
    this.tickets = options.tickets;
    this.repo = options.repo;
    this.audit = options.audit;
    this.settings = options.settings;
    this.bus = options.bus;
    this.linkKey = options.linkKey;
    this.now = options.now ?? (() => new Date());
    // A cancelled, merged or closed request needs no more decisions.
    this.bus.on('ticket.changed', async (event) => {
      const to = event.statusCategory?.to;
      if (to === 'CANCELLED' || to === 'CLOSED') await this.repo.cancelPending(event.ticketId);
    });
  }

  // --- chains (admin) ---

  async listChains(): Promise<ApprovalChain[]> {
    const chains = await this.repo.listChains();
    const names = await this.refNames(chains.flatMap((c) => c.steps));
    return chains.map((c) => chainView(c, names));
  }

  async createChain(input: ChainInput, actor: AuditActor): Promise<{ id: string }> {
    await this.checkSteps(input);
    const id = await this.repo.createChain(input);
    await this.record(actor, 'servicedesk.approvalChain.created', id, { ...input });
    return { id };
  }

  async updateChain(id: string, input: ChainInput, actor: AuditActor): Promise<void> {
    const before = await this.chain(id);
    await this.checkSteps(input);
    await this.repo.updateChain(id, input);
    await this.record(actor, 'servicedesk.approvalChain.updated', id, {
      changes: changes(
        { ...before, steps: JSON.stringify(before.steps.map(stepData)) },
        { ...input, steps: JSON.stringify(input.steps) },
      ),
    });
  }

  async deleteChain(id: string, actor: AuditActor): Promise<void> {
    const chain = await this.chain(id);
    if (chain.itemCount > 0) throw new ConflictError('in_use', 'Catalogue items use this chain');
    await this.repo.deleteChain(id, this.now());
    await this.record(actor, 'servicedesk.approvalChain.deleted', id, { name: chain.name });
  }

  // --- the flow ---

  /**
   * Start a new catalogue request: run the budget check, then the chain steps whose condition
   * holds (and the budget step). Without any step the request goes on at once.
   */
  async start(ticketId: string): Promise<void> {
    const ticket = await this.repo.ticket(ticketId);
    if (!ticket) return;
    const budget = (await this.budget?.check(ticketId)) ?? null;
    const chain = ticket.approvalChainId ? await this.repo.findChain(ticket.approvalChainId) : null;
    const [first] = flowOf(chain, budget);
    if (!first) {
      await this.budget?.approved(ticketId);
      return;
    }
    await this.tickets.approvalMove(ticketId, 'PENDING', null, []);
    await this.openStep(ticket, chain, first, null, budget);
  }

  async decide(
    id: string,
    input: DecisionInput,
    userId: string,
    via: ApprovalChannel = 'PORTAL',
  ): Promise<void> {
    const row = await this.mine(id, userId);
    if (row.status !== 'PENDING') throw decided();
    // Evidence: the budget as the approver saw it.
    const budget = (await this.budget?.facts(row.ticketId)) ?? null;
    const snapshot = budget ? JSON.stringify(requestBudgetSchema.parse(budget)) : null;
    if (!(await this.repo.decide(id, input.decision, input.comment, via, this.now(), snapshot))) {
      throw decided();
    }
    await this.bus.emit('approval.decided', {
      ticketId: row.ticketId,
      approvalId: id,
      approverId: userId,
      decision: input.decision,
    });
    const event: EventData = {
      kind: 'APPROVAL_DECIDED',
      field: stepField(row.stepOrder),
      newValue: input.decision,
    };
    if (input.decision === 'REJECTED') {
      await this.repo.cancelPending(row.ticketId);
      await this.tickets.approvalMove(row.ticketId, 'CANCELLED', userId, [event]);
      return;
    }
    const ticket = await this.repo.ticket(row.ticketId);
    const chainId = row.chainId ?? ticket?.approvalChainId ?? null;
    const chain = chainId ? await this.repo.findChain(chainId) : null;
    const rule = chain?.steps.find((s) => s.id === row.stepId)?.rule ?? 'ANY';
    if (rule === 'ANY') await this.repo.cancelPending(row.ticketId, row.stepOrder);
    const all = await this.repo.ofTicket(row.ticketId);
    if (all.some((a) => a.status === 'PENDING')) {
      await this.tickets.approvalMove(row.ticketId, null, userId, [event]);
      return;
    }
    // Steps are found by order: an edited chain applies from the next step on.
    const next = flowOf(chain, budget).find((s) => s.sortOrder > row.stepOrder);
    if (next && ticket) {
      await this.tickets.approvalMove(row.ticketId, null, userId, [event]);
      await this.openStep(ticket, chain, next, userId, budget);
    } else {
      await this.tickets.approvalMove(row.ticketId, 'OPEN', userId, [event]);
      await this.budget?.approved(row.ticketId);
    }
  }

  // --- reading ---

  async listMine(userId: string, status?: ApprovalStatus): Promise<Approval[]> {
    return this.views(await this.repo.ofApprover(userId, status));
  }

  async getMine(id: string, userId: string): Promise<ApprovalDetail> {
    return this.detail(await this.mine(id, userId));
  }

  async ofTicket(ticketId: string, principal: Principal): Promise<Approval[]> {
    await this.tickets.requireReadable(ticketId, principal);
    return this.views(await this.repo.ofTicket(ticketId));
  }

  // --- email links (ADR-009) ---

  /** A link token for one approval (sent by email in M10). */
  async linkToken(approvalId: string): Promise<string> {
    const row = await this.repo.find(approvalId);
    if (!row) throw new NotFoundError();
    const days = await this.settings.get('approvals.linkExpiryDays');
    return signApprovalLink(this.linkKey, {
      approvalId,
      expiresAt: new Date(this.now().getTime() + days * 86_400_000),
    });
  }

  async getByLink(token: string, userId: string): Promise<ApprovalDetail> {
    return this.getMine(await this.fromLink(token, userId), userId);
  }

  async decideByLink(token: string, input: DecisionInput, userId: string): Promise<void> {
    await this.decide(await this.fromLink(token, userId), input, userId, 'EMAIL_LINK');
  }

  // --- helpers ---

  /** The approval id of a valid link for this user; a link for someone else is refused. */
  private async fromLink(token: string, userId: string): Promise<string> {
    const link = verifyApprovalLink(this.linkKey, token, this.now());
    if (!link) throw new AppError(400, 'approval_link_invalid', 'Invalid or expired link');
    const row = await this.repo.find(link.approvalId);
    if (!row) throw new AppError(400, 'approval_link_invalid', 'Invalid or expired link');
    if (row.approverId !== userId) throw new ForbiddenError();
    return row.id;
  }

  private async openStep(
    ticket: TicketFacts,
    chain: ChainRow | null,
    step: FlowStep,
    actorId: string | null,
    budget: BudgetFacts | null,
  ): Promise<void> {
    const existing = await this.repo.ofTicket(ticket.id);
    if (existing.some((a) => a.stepOrder === step.sortOrder)) return; // opened in parallel
    const { approvers, noManager } = await this.approversOf(step, ticket.requesterId, budget);
    const ids = await this.repo.create(
      approvers.map((approverId) => ({
        ticketId: ticket.id,
        chainId: chain?.id ?? null,
        stepId: step.id,
        stepOrder: step.sortOrder,
        approverId,
      })),
    );
    const names = await this.repo.names(approvers);
    // No approver: the request stays pending until an admin sets a manager or the fallback
    // approver and the desk moves it on by hand (ADR-010).
    await this.tickets.approvalMove(ticket.id, null, actorId, [
      {
        kind: 'APPROVAL_REQUESTED',
        field: stepField(step.sortOrder),
        oldValue: noManager ? 'NO_MANAGER' : null,
        newValue:
          approvers.length > 0
            ? approvers.map((id) => names.get(id) ?? id).join(', ')
            : 'NO_APPROVER',
      },
    ]);
    if (ids.length > 0) {
      await this.bus.emit('approval.requested', {
        ticketId: ticket.id,
        approvalIds: ids,
        overBudget: step.sortOrder === BUDGET_STEP_ORDER,
        budget: budget ? requestBudgetSchema.parse(budget) : null,
      });
    }
  }

  /** Active approvers of a step. The requester never approves a team step of their own request. */
  private async approversOf(
    step: FlowStep,
    requesterId: string,
    budget: BudgetFacts | null,
  ): Promise<{ approvers: string[]; noManager: boolean }> {
    if (step.approverType === 'BUDGET') {
      // The line's owner, else the budget admin, else the approvals fallback approver.
      const candidates = [
        budget?.lineOwnerId ?? null,
        (await this.settings.get('budget.fallbackApproverId')) || null,
        (await this.settings.get('approvals.fallbackApproverId')) || null,
      ];
      const active = await this.repo.activeUsers(candidates);
      const first = candidates.find((id) => id !== null && active.has(id));
      return { approvers: first ? [first] : [], noManager: false };
    }
    if (step.approverType === 'USER') {
      const active = await this.repo.activeUsers([step.approverRef]);
      return { approvers: [...active], noManager: false };
    }
    if (step.approverType === 'TEAM') {
      const members = step.approverRef ? await this.repo.activeTeamMembers(step.approverRef) : [];
      return { approvers: members.filter((m) => m !== requesterId), noManager: false };
    }
    const manager = await this.repo.managerOf(requesterId);
    const fallback = await this.settings.get('approvals.fallbackApproverId');
    const active = await this.repo.activeUsers([manager, fallback]);
    if (manager && active.has(manager)) return { approvers: [manager], noManager: false };
    return { approvers: fallback && active.has(fallback) ? [fallback] : [], noManager: true };
  }

  private async checkSteps(input: ChainInput): Promise<void> {
    const users = await this.repo.activeUsers(
      input.steps.filter((s) => s.approverType === 'USER').map((s) => s.approverRef),
    );
    for (const [index, step] of input.steps.entries()) {
      const ref = step.approverRef ?? '';
      const ok =
        step.approverType === 'REQUESTER_MANAGER' ||
        (step.approverType === 'USER' && users.has(ref)) ||
        (step.approverType === 'TEAM' && (await this.repo.activeTeamExists(ref)));
      if (!ok) throw new UnknownReferenceError(`steps.${String(index)}.approverRef`);
    }
  }

  private async mine(id: string, userId: string): Promise<ApprovalRow> {
    const row = await this.repo.find(id);
    // Someone else's approval is not even shown to exist.
    if (row?.approverId !== userId) throw new NotFoundError();
    return row;
  }

  private async views(rows: readonly ApprovalRow[]): Promise<Approval[]> {
    const tickets = await this.repo.tickets(rows.map((r) => r.ticketId));
    const names = await this.repo.names([
      ...rows.map((r) => r.approverId),
      ...[...tickets.values()].map((t) => t.requesterId),
    ]);
    return rows.flatMap((r) => {
      const ticket = tickets.get(r.ticketId);
      if (!ticket) return [];
      return [
        {
          id: r.id,
          ticket: { id: r.ticketId, number: ticket.number, title: ticket.title },
          requester: {
            id: ticket.requesterId,
            displayName: names.get(ticket.requesterId) ?? '',
          },
          stepOrder: r.stepOrder,
          approver: { id: r.approverId, displayName: names.get(r.approverId) ?? '' },
          status: r.status,
          comment: r.comment,
          decidedAt: r.decidedAt?.toISOString() ?? null,
          decidedVia: r.decidedVia,
          createdAt: r.createdAt.toISOString(),
        },
      ];
    });
  }

  private async detail(row: ApprovalRow): Promise<ApprovalDetail> {
    const [view] = await this.views([row]);
    const ticket = await this.repo.ticket(row.ticketId);
    if (!view || !ticket) throw new NotFoundError();
    const budget = (await this.budget?.facts(row.ticketId)) ?? null;
    return {
      ...view,
      descriptionHtml: ticket.descriptionHtml,
      catalogItemName: ticket.catalogItemName,
      budget: budget ? requestBudgetSchema.parse(budget) : null,
      budgetSnapshot: parseSnapshot(row.budgetSnapshot),
    };
  }

  private async refNames(steps: readonly StepRow[]): Promise<Map<string, string>> {
    return this.repo.names(
      steps.filter((s) => s.approverType === 'USER').map((s) => s.approverRef),
      steps.filter((s) => s.approverType === 'TEAM').map((s) => s.approverRef),
    );
  }

  private async chain(id: string): Promise<ChainRow> {
    const row = await this.repo.findChain(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'ApprovalChain',
      entityId,
      details,
    });
  }
}

const decided = () => new ConflictError('approval_decided', 'Already decided');

function stepData(s: StepRow) {
  return {
    approverType: s.approverType,
    approverRef: s.approverRef,
    rule: s.rule,
    condition: s.condition,
    conditionAmount: s.conditionAmount,
  };
}

function chainView(c: ChainRow, names: Map<string, string>): ApprovalChain {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    isActive: c.isActive,
    itemCount: c.itemCount,
    steps: c.steps.map((s) => ({
      ...stepData(s),
      approverName: s.approverRef ? (names.get(s.approverRef) ?? null) : null,
    })),
  };
}
