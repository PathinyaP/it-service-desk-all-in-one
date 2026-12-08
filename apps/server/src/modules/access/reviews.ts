import {
  type AccessReviewDetail,
  type accessReviewDecideSchema,
  type accessReviewInputSchema,
  type AccessReviewItem,
  type AccessReviewSummary,
  type ticketCreateSchema,
} from '@itdesk/shared';
import ExcelJS from 'exceljs';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { Principal } from '../rbac/principal.ts';
import type {
  AccessReviewRepository,
  CampaignRow,
  ItemRow,
  NewItem,
  Person,
} from './reviews-repo.ts';

type CampaignInput = z.infer<typeof accessReviewInputSchema>;
type DecideInput = z.infer<typeof accessReviewDecideSchema>;

/** Creates the follow-up ticket of a remove/modify decision (TicketService). */
export interface FollowUpTickets {
  create(
    input: z.infer<typeof ticketCreateSchema>,
    principal: Principal,
  ): Promise<{ id: string; number: string }>;
}

const ENTITY = 'AccessReviewCampaign';
const FINAL = (item: ItemRow) => item.decision !== null && item.decision !== 'NOT_SURE';
const DONE_TICKET = new Set(['RESOLVED', 'CLOSED', 'CANCELLED']);
const day = (date: Date) => date.toISOString().slice(0, 10);
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

/**
 * Access review campaigns (docs/11 §3.2, FR-AUD-8). Start snapshots the active grants in scope
 * into items, each with a reviewer from the rule (system owner, user's manager or named; the
 * campaign's reviewer when the rule finds nobody active). Reviewers decide their own items;
 * REMOVE/MODIFY raises a ticket for the system's technical team. Close needs a final decision on
 * every item and every follow-up ticket done.
 */
export class AccessReviewService {
  private readonly repo: AccessReviewRepository;
  private readonly audit: AuditService;
  private readonly tickets: FollowUpTickets;
  private readonly now: () => Date;

  constructor(options: {
    repo: AccessReviewRepository;
    audit: AuditService;
    tickets: FollowUpTickets;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.tickets = options.tickets;
    this.now = options.now ?? (() => new Date());
  }

  async list(): Promise<AccessReviewSummary[]> {
    const campaigns = await this.repo.list();
    const items = await this.repo.items({ campaignIds: campaigns.map((c) => c.id) });
    const [people, tickets] = await Promise.all([
      this.repo.people(campaigns.flatMap((c) => [c.reviewerId, c.createdById])),
      this.repo.tickets(items.map((i) => i.followUpTicketId)),
    ]);
    return campaigns.map((c) =>
      this.summary(
        c,
        items.filter((i) => i.campaignId === c.id),
        people,
        tickets,
      ),
    );
  }

  async get(id: string): Promise<AccessReviewDetail> {
    const campaign = await this.campaign(id);
    const items = await this.repo.items({ campaignIds: [id] });
    const views = await this.itemViews(items, new Map([[id, campaign]]));
    const [people, tickets] = await Promise.all([
      this.repo.people([campaign.reviewerId, campaign.createdById]),
      this.repo.tickets(items.map((i) => i.followUpTicketId)),
    ]);
    return { ...this.summary(campaign, items, people, tickets), items: views };
  }

  async create(input: CampaignInput, actor: AuditActor): Promise<string> {
    await this.checkReviewer(input.reviewerId);
    const id = await this.repo.create(this.data(input), actor.id, this.now());
    await this.record(actor, 'access.review.created', id, { ...input });
    return id;
  }

  async update(id: string, input: CampaignInput, actor: AuditActor): Promise<void> {
    const campaign = await this.campaign(id);
    if (campaign.status !== 'DRAFT') throw stateError();
    await this.checkReviewer(input.reviewerId);
    await this.repo.update(id, this.data(input));
    await this.record(actor, 'access.review.updated', id, { ...input });
  }

  async start(id: string, actor: AuditActor): Promise<void> {
    const campaign = await this.campaign(id);
    if (campaign.status !== 'DRAFT') throw stateError();
    const grants = await this.repo.scopeGrants(campaign.scope);
    if (grants.length === 0) throw new ConflictError('review_empty', 'No access in scope');
    const people = await this.repo.people(
      grants.flatMap((g) => [g.account.userId, g.account.system.businessOwnerId]),
    );
    const managers = await this.repo.people([...people.values()].map((p) => p.managerId));
    const fallback = campaign.reviewerId
      ? (await this.repo.people([campaign.reviewerId])).get(campaign.reviewerId)
      : undefined;
    const active = (person: Person | undefined) => (person?.isActive ? person.id : null);
    const items: NewItem[] = [];
    let missing = 0;
    for (const g of grants) {
      const ruled =
        campaign.reviewerRule === 'SYSTEM_OWNER'
          ? active(people.get(g.account.system.businessOwnerId ?? ''))
          : campaign.reviewerRule === 'USER_MANAGER'
            ? active(managers.get(people.get(g.account.userId ?? '')?.managerId ?? ''))
            : null;
      const reviewerId = ruled ?? active(fallback);
      if (!reviewerId) {
        missing += 1;
        continue;
      }
      items.push({
        grantId: g.id,
        userId: g.account.userId,
        systemId: g.account.systemId,
        roleId: g.roleId,
        accountName: g.account.accountName,
        reviewerId,
      });
    }
    if (missing > 0) {
      throw new AppError(409, 'review_no_reviewer', 'Some access has no reviewer', { missing });
    }
    await this.repo.start(id, items, this.now());
    await this.record(actor, 'access.review.started', id, { items: items.length });
  }

  async cancel(id: string, actor: AuditActor): Promise<void> {
    const campaign = await this.campaign(id);
    if (campaign.status !== 'DRAFT' && campaign.status !== 'OPEN') throw stateError();
    await this.repo.setStatus(id, 'CANCELLED', this.now());
    await this.record(actor, 'access.review.cancelled', id, {});
  }

  async close(id: string, actor: AuditActor): Promise<void> {
    const campaign = await this.campaign(id);
    if (campaign.status !== 'OPEN') throw stateError();
    const items = await this.repo.items({ campaignIds: [id] });
    const tickets = await this.repo.tickets(items.map((i) => i.followUpTicketId));
    const undecided = items.filter((i) => !FINAL(i)).length;
    const openTickets = [...tickets.values()].filter(
      (t) => !DONE_TICKET.has(t.statusCategory),
    ).length;
    if (undecided > 0 || openTickets > 0) {
      throw new AppError(409, 'review_open_items', 'Items or follow-up tickets are still open', {
        undecided,
        openTickets,
      });
    }
    await this.repo.setStatus(id, 'CLOSED', this.now());
    await this.record(actor, 'access.review.closed', id, { items: items.length });
  }

  /** The reviewer's items in open campaigns. */
  async mine(reviewerId: string): Promise<AccessReviewItem[]> {
    const items = await this.repo.items({ reviewerId });
    const campaigns = new Map<string, CampaignRow>();
    for (const campaignId of new Set(items.map((i) => i.campaignId))) {
      const c = await this.repo.find(campaignId);
      if (c) campaigns.set(campaignId, c);
    }
    return this.itemViews(items, campaigns);
  }

  /** Decide own items; REMOVE/MODIFY raises one follow-up ticket per item. */
  async decide(input: DecideInput, actor: AuditActor): Promise<void> {
    const items = await this.repo.itemsById(input.itemIds);
    if (
      items.length !== new Set(input.itemIds).size ||
      items.some((i) => i.reviewerId !== actor.id)
    ) {
      throw new UnknownReferenceError('itemIds');
    }
    const campaigns = new Map<string, CampaignRow>();
    for (const campaignId of new Set(items.map((i) => i.campaignId))) {
      const c = await this.repo.find(campaignId);
      if (c?.status !== 'OPEN') throw stateError();
      campaigns.set(campaignId, c);
    }
    if (items.some(FINAL)) throw new ConflictError('review_decided', 'Already decided');

    const now = this.now();
    const followUp = input.decision === 'REMOVE' || input.decision === 'MODIFY';
    const [systems, roles, people] = await Promise.all([
      this.repo.systems(followUp ? items.map((i) => i.systemId) : []),
      this.repo.roles(followUp ? items.map((i) => i.roleId) : []),
      this.repo.people(followUp ? items.map((i) => i.userId) : []),
    ]);
    // The reviewer may be a requester; the follow-up still goes to the system's team.
    const raiser = new Principal(actor.id, ['ticket.create', 'ticket.update.all'], []);
    for (const item of items) {
      let followUpTicketId: string | null = null;
      if (followUp) {
        const system = systems.get(item.systemId);
        const role = roles.get(item.roleId)?.name ?? '';
        const who = people.get(item.userId ?? '')?.displayName ?? item.accountName;
        const verb = input.decision === 'REMOVE' ? 'Remove' : 'Change';
        const ticket = await this.tickets.create(
          {
            type: 'SERVICE_REQUEST',
            title: `Access review: ${verb} ${role} of ${who} on ${system?.name ?? ''}`.slice(
              0,
              200,
            ),
            descriptionHtml: `<p>${escapeHtml(campaigns.get(item.campaignId)?.name ?? '')}: ${escapeHtml(
              `${verb} role "${role}" of account "${item.accountName}".`,
            )}</p><p>${escapeHtml(input.comment ?? '')}</p>`,
            impact: 'LOW',
            urgency: 'LOW',
            categoryId: null,
            serviceId: null,
            locationId: null,
            requesterId: actor.id,
            onBehalfOfId: null,
            teamId: system?.technicalTeamId ?? null,
            assigneeId: null,
            attachmentIds: [],
          },
          raiser,
        );
        followUpTicketId = ticket.id;
      }
      await this.repo.decide(item.id, {
        decision: input.decision,
        comment: input.comment,
        decidedAt: now,
        followUpTicketId,
      });
      await this.record(actor, 'access.review.decided', item.campaignId, {
        itemId: item.id,
        grantId: item.grantId,
        decision: input.decision,
        comment: input.comment,
        followUpTicketId,
      });
    }
  }

  /** Evidence pack as XLSX: the campaign and every item with its decision and follow-up. */
  async evidenceXlsx(id: string): Promise<{ name: string; data: Buffer }> {
    const c = await this.get(id);
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Campaign');
    const rows: [string, string | number][] = [
      ['Campaign', c.name],
      ['Status', c.status],
      [
        'Systems',
        c.scope.systemIds.length === 0
          ? 'All active systems'
          : c.items
              .map((i) => i.system.name)
              .filter((n, i, all) => all.indexOf(n) === i)
              .join(', '),
      ],
      ['Privileged only', c.scope.privilegedOnly ? 'yes' : 'no'],
      ['Reviewer rule', c.reviewerRule],
      ['Reviewer / fallback', c.reviewer?.displayName ?? ''],
      ['Created by', c.createdBy?.displayName ?? ''],
      ['Started', c.startAt ?? ''],
      ['Due', c.dueAt],
      ['Closed', c.closedAt ?? ''],
      ['Items', c.totals.items],
      ['Decided', c.totals.decided],
      ['Remove or change', c.totals.removals],
      ['Open follow-up tickets', c.totals.openFollowUps],
    ];
    for (const row of rows) sheet.addRow(row);
    sheet.getColumn(1).font = { bold: true };
    sheet.getColumn(1).width = 24;
    sheet.getColumn(2).width = 60;
    const items = book.addWorksheet('Items');
    items.addRow([
      'System',
      'Account',
      'User',
      'Role',
      'Privileged',
      'Reviewer',
      'Decision',
      'Comment',
      'Decided at',
      'Follow-up ticket',
      'Ticket status',
      'Ticket resolved at',
    ]).font = { bold: true };
    for (const i of c.items) {
      items.addRow([
        i.system.name,
        i.accountName,
        i.user?.displayName ?? '',
        i.roleName,
        i.isPrivileged ? 'yes' : 'no',
        i.reviewer.displayName,
        i.decision ?? '',
        i.comment ?? '',
        i.decidedAt ?? '',
        i.followUpTicket?.number ?? '',
        i.followUpTicket?.statusCategory ?? '',
        i.followUpTicket?.resolvedAt ?? '',
      ]);
    }
    items.columns.forEach((column) => {
      column.width = 20;
    });
    const data = Buffer.from(await book.xlsx.writeBuffer());
    return { name: `access-review-${day(new Date(c.createdAt))}.xlsx`, data };
  }

  // --- helpers ---

  private async campaign(id: string): Promise<CampaignRow> {
    const campaign = await this.repo.find(id);
    if (!campaign) throw new NotFoundError();
    return campaign;
  }

  private data(input: CampaignInput) {
    return {
      name: input.name,
      scope: input.scope,
      reviewerRule: input.reviewerRule,
      reviewerId: input.reviewerId,
      dueAt: new Date(`${input.dueAt}T00:00:00.000Z`),
    };
  }

  private async checkReviewer(id: string | null): Promise<void> {
    if (id && !(await this.repo.people([id])).get(id)?.isActive) {
      throw new UnknownReferenceError('reviewerId');
    }
  }

  private summary(
    c: CampaignRow,
    items: readonly ItemRow[],
    people: ReadonlyMap<string, Person>,
    tickets: Awaited<ReturnType<AccessReviewRepository['tickets']>>,
  ): AccessReviewSummary {
    const person = (id: string | null) =>
      id ? { id, displayName: people.get(id)?.displayName ?? '' } : null;
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      scope: c.scope,
      reviewerRule: c.reviewerRule,
      reviewer: person(c.reviewerId),
      startAt: c.status === 'DRAFT' ? null : c.startAt.toISOString(),
      dueAt: day(c.dueAt),
      closedAt: c.closedAt?.toISOString() ?? null,
      createdBy: person(c.createdById),
      createdAt: c.createdAt.toISOString(),
      totals: {
        items: items.length,
        decided: items.filter(FINAL).length,
        removals: items.filter((i) => i.decision === 'REMOVE' || i.decision === 'MODIFY').length,
        openFollowUps: items.filter((i) => {
          const t = i.followUpTicketId ? tickets.get(i.followUpTicketId) : undefined;
          return t !== undefined && !DONE_TICKET.has(t.statusCategory);
        }).length,
      },
    };
  }

  private async itemViews(
    items: readonly ItemRow[],
    campaigns: ReadonlyMap<string, CampaignRow>,
  ): Promise<AccessReviewItem[]> {
    const [systems, roles, people, tickets] = await Promise.all([
      this.repo.systems(items.map((i) => i.systemId)),
      this.repo.roles(items.map((i) => i.roleId)),
      this.repo.people(items.flatMap((i) => [i.userId, i.reviewerId])),
      this.repo.tickets(items.map((i) => i.followUpTicketId)),
    ]);
    return items.map((i) => {
      const ticket = i.followUpTicketId ? tickets.get(i.followUpTicketId) : undefined;
      const campaign = campaigns.get(i.campaignId);
      return {
        id: i.id,
        campaignId: i.campaignId,
        campaignName: campaign?.name ?? '',
        dueAt: campaign ? day(campaign.dueAt) : '',
        grantId: i.grantId,
        system: { id: i.systemId, name: systems.get(i.systemId)?.name ?? '' },
        accountName: i.accountName,
        user: i.userId
          ? { id: i.userId, displayName: people.get(i.userId)?.displayName ?? '' }
          : null,
        roleName: roles.get(i.roleId)?.name ?? '',
        isPrivileged: roles.get(i.roleId)?.isPrivileged ?? false,
        reviewer: { id: i.reviewerId, displayName: people.get(i.reviewerId)?.displayName ?? '' },
        decision: i.decision,
        comment: i.comment,
        decidedAt: i.decidedAt?.toISOString() ?? null,
        followUpTicket: ticket
          ? {
              id: ticket.id,
              number: ticket.number,
              statusCategory: ticket.statusCategory,
              resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
            }
          : null,
      };
    });
  }

  private record(
    actor: AuditActor,
    action: string,
    campaignId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: ENTITY,
      entityId: campaignId,
      details,
    });
  }
}

const stateError = () => new ConflictError('review_state', 'Not possible in this state');
