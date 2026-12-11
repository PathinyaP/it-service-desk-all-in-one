import {
  PRIORITY,
  type AutomationAction,
  type Impact,
  type Priority,
  type SlaClockView,
  type SlaMetric,
  type StatusCategory,
  type TicketDetail,
  type TicketEvent,
  type TicketPage,
  type TicketStatus,
  type TicketBulkResult,
  type TicketType,
  type Urgency,
  type ticketAssignSchema,
  type ticketBulkSchema,
  type ticketCreateSchema,
  type ticketIdentitySchema,
  type ticketLinkCreateSchema,
  type ticketListQuerySchema,
  type ticketPrioritySchema,
  type ticketStatusChangeSchema,
  type ticketUpdateSchema,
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
import { sanitizeRichText } from '../../core/html.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { FileService } from '../files/service.ts';
import type { Principal } from '../rbac/principal.ts';
import './events.ts';
import {
  canMove,
  formatTicketNumber,
  isFinal,
  lifecycleStamps,
  ticketCounterKey,
  yearIn,
} from './lifecycle.ts';
import type { EventData, SlaFacts, TicketChanges, TicketRepository, TicketRow } from './repo.ts';

type CreateInput = z.infer<typeof ticketCreateSchema>;
type UpdateInput = z.infer<typeof ticketUpdateSchema>;
/** Most rows in one ticket export. */
const EXPORT_MAX_TICKETS = 10_000;
/** Automation actions that change the ticket (notify is sent by module notify). */
export type AutomationTicketAction = Exclude<AutomationAction, { type: 'notify' }>;

/** Reopened or raised for someone else: the old identity check no longer holds. */
const IDENTITY_CLEARED = {
  identityMethod: null,
  identityVerifiedAt: null,
  identityVerifiedById: null,
} as const;

/** Priority from impact × urgency (the SLA module owns the matrix). */
export interface PriorityLookup {
  priorityFor(impact: Impact, urgency: Urgency): Promise<Priority>;
}

/** SLA clocks per ticket (the SLA module owns them; FR-SLA-4). */
export interface SlaClockLookup {
  clocksFor(ticketIds: readonly string[]): Promise<Map<string, SlaClockView[]>>;
}

/** A ticket raised from a catalogue item: routed to the item's team, answers kept as JSON. */
export interface CatalogOrigin {
  catalogItemId: string;
  formAnswers: string;
  teamId: string | null;
}

/** What an SLA escalation does to a ticket (docs/04-workflows.md §4). */
export interface SlaEscalation {
  kind: 'SLA_WARNING' | 'SLA_BREACHED';
  metric: SlaMetric;
  raisePriority: boolean;
  reassignTeamId: string | null;
}

/**
 * Ticket service (FR-TKT-1…7): create, change, assign, status moves, convert, merge, link.
 * Every change writes `TicketEvent` history in the same transaction and publishes
 * `ticket.changed`. Row access: `ticket.read.*` to see, `ticket.update.*` to work on it
 * (404 when not visible, 403 when visible but read-only).
 */
export class TicketService {
  private readonly repo: TicketRepository;
  private readonly settings: SettingsService;
  private readonly bus: EventBus;
  private readonly audit: AuditService;
  private readonly priorities: PriorityLookup;
  private readonly files: FileService;
  private readonly sla: SlaClockLookup | null;
  private readonly closeChecks: ((ticketId: string) => Promise<void>)[] = [];
  private readonly now: () => Date;

  constructor(options: {
    repo: TicketRepository;
    settings: SettingsService;
    bus: EventBus;
    audit: AuditService;
    priorities: PriorityLookup;
    files: FileService;
    sla?: SlaClockLookup;
    now?: () => Date;
  }) {
    this.files = options.files;
    this.sla = options.sla ?? null;
    this.priorities = options.priorities;
    this.repo = options.repo;
    this.settings = options.settings;
    this.bus = options.bus;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * A check run before the desk resolves or closes a ticket; it throws to refuse (e.g. the leaver
   * check of module access). Added after construction because those modules depend on tickets.
   */
  addCloseCheck(check: (ticketId: string) => Promise<void>): void {
    this.closeChecks.push(check);
  }

  listStatuses(): Promise<TicketStatus[]> {
    return this.repo.listStatuses();
  }

  // --- create ---

  async create(
    input: CreateInput,
    principal: Principal,
    catalog?: CatalogOrigin,
    email?: { threadKey: string },
  ): Promise<{ id: string; number: string }> {
    const me = principal.userId;
    const agent = principal.scope('ticket.update') !== null;
    if (
      !agent &&
      ((input.requesterId !== null && input.requesterId !== me) ||
        input.teamId !== null ||
        input.assigneeId !== null ||
        input.source !== undefined)
    ) {
      // Requesters raise tickets for themselves; routing is the desk's job.
      throw new ForbiddenError();
    }
    const requesterId = input.requesterId ?? me;
    const users = await this.repo.activeUserIds([requesterId, input.onBehalfOfId]);
    if (!users.has(requesterId)) throw new UnknownReferenceError('requesterId');
    if (input.onBehalfOfId && !users.has(input.onBehalfOfId)) {
      throw new UnknownReferenceError('onBehalfOfId');
    }
    await this.checkReferences(input);
    // The item's team is the catalogue's routing, not the requester's choice.
    const teamId = input.teamId ?? catalog?.teamId ?? null;
    if (teamId && !(await this.repo.activeTeamExists(teamId))) {
      throw new UnknownReferenceError('teamId');
    }
    await this.checkAssignment(principal, input.teamId, input.assigneeId, null);
    if (!(await this.files.ownsPending(input.attachmentIds, me))) {
      throw new UnknownReferenceError('attachmentIds');
    }

    // Lifecycle: an assigned ticket starts OPEN (docs/04-workflows.md §1).
    const status = input.assigneeId
      ? await this.firstStatus('OPEN')
      : await this.defaultNewStatus();
    const createdAt = this.now();
    const prefixes = await this.settings.get('tickets.numberPrefixes');
    const year = yearIn(await this.settings.get('general.timeZone'), createdAt);
    const created = await this.repo.create(
      {
        type: input.type,
        title: input.title,
        descriptionHtml: sanitizeRichText(input.descriptionHtml),
        statusId: status.id,
        statusCategory: status.category,
        impact: input.impact,
        urgency: input.urgency,
        priority: await this.matrixPriority(input.impact, input.urgency),
        source: input.source ?? (agent ? 'AGENT' : 'PORTAL'),
        requesterId,
        onBehalfOfId: input.onBehalfOfId,
        assigneeId: input.assigneeId,
        teamId,
        categoryId: input.categoryId,
        serviceId: input.serviceId,
        locationId: input.locationId,
        catalogItemId: catalog?.catalogItemId ?? null,
        formAnswers: catalog?.formAnswers ?? null,
        emailThreadKey: email?.threadKey ?? null,
      },
      ticketCounterKey(input.type, year),
      (sequence) => formatTicketNumber(prefixes[input.type], year, sequence),
      me,
    );
    await this.files.attachPending(input.attachmentIds, me, {
      entity: 'Ticket',
      entityId: created.id,
    });
    await this.bus.emit('ticket.created', {
      ticketId: created.id,
      number: created.number,
      type: input.type,
      actorId: me,
      requesterId,
      teamId,
      assigneeId: input.assigneeId,
      statusCategory: status.category,
      source: input.source ?? (agent ? 'AGENT' : 'PORTAL'),
    });
    return created;
  }

  // --- read ---

  async list(
    query: z.infer<typeof ticketListQuerySchema>,
    principal: Principal,
  ): Promise<TicketPage> {
    const { page, pageSize } = query;
    const result = await this.listRows(query, (page - 1) * pageSize, pageSize, principal);
    const clocks = await this.sla?.clocksFor(result.items.map((t) => t.id));
    const items = result.items.map((t) => ({ ...t, sla: clocks?.get(t.id) ?? [] }));
    return { ...result, items, page, pageSize };
  }

  /** The list with the same filters as header + rows (CSV/XLSX export), newest first. */
  async exportRows(
    query: Omit<z.infer<typeof ticketListQuerySchema>, 'page' | 'pageSize'>,
    principal: Principal,
  ): Promise<string[][]> {
    const { items } = await this.listRows(query, 0, EXPORT_MAX_TICKETS, principal);
    return [
      [
        'number',
        'type',
        'title',
        'status',
        'priority',
        'team',
        'assignee',
        'requester',
        'createdAt',
        'updatedAt',
      ],
      ...items.map((t) => [
        t.number,
        t.type,
        t.title,
        t.status.label,
        t.priority,
        t.teamName ?? '',
        t.assignee?.displayName ?? '',
        t.requester.displayName,
        t.createdAt,
        t.updatedAt,
      ]),
    ];
  }

  private listRows(
    query: Omit<z.infer<typeof ticketListQuerySchema>, 'page' | 'pageSize'>,
    skip: number,
    take: number,
    principal: Principal,
  ) {
    const scope = principal.scope('ticket.read');
    if (scope === null) throw new ForbiddenError();
    return this.repo.list(
      {
        search: query.search,
        statusCategories: query.statusCategory,
        type: query.type,
        priorities: query.priority,
        teamId: query.teamId,
        assigneeId: query.assigneeId === 'none' ? null : query.assigneeId,
        requesterId: query.requesterId,
        skip,
        take,
      },
      scope === 'all'
        ? { kind: 'all' }
        : {
            kind: 'rows',
            userId: principal.userId,
            teamIds: scope === 'team' ? principal.teamIds : [],
          },
    );
  }

  async get(id: string, principal: Principal): Promise<TicketDetail> {
    const row = await this.requireReadable(id, principal);
    const detail = await this.repo.detail(id);
    if (!detail) throw new NotFoundError();
    const files = await this.files.viewsFor('Ticket', [id]);
    const clocks = await this.sla?.clocksFor([id]);
    const identityCheck =
      principal.canReach('ticket.update', ownership(row)) && (await this.needsIdentity(row))
        ? {
            methods: await this.settings.get('security.identityCheck.methods'),
            verified: await this.repo.identityVerification(id),
          }
        : null;
    return {
      ...detail,
      identityCheck,
      sla: clocks?.get(id) ?? [],
      attachments: files.get(id) ?? [],
    };
  }

  // --- SLA (system, no principal) ---

  slaFacts(id: string): Promise<SlaFacts | null> {
    return this.repo.slaFacts(id);
  }

  /** Record an SLA warning or breach and run its actions, as the system (no actor). */
  async escalate(id: string, escalation: SlaEscalation): Promise<void> {
    const row = await this.repo.find(id);
    if (!row) return;
    const changes: TicketChanges = {};
    const events: EventData[] = [
      { kind: escalation.kind, field: 'sla', newValue: escalation.metric },
    ];
    const higher = PRIORITY[PRIORITY.indexOf(row.priority) + 1];
    if (escalation.raisePriority && higher && !isFinal(row.statusCategory)) {
      changes.priority = higher;
      events.push({
        kind: 'FIELD_CHANGED',
        field: 'priority',
        oldValue: row.priority,
        newValue: higher,
      });
    }
    const team = escalation.reassignTeamId;
    if (team && team !== row.teamId && (await this.repo.activeTeamExists(team))) {
      Object.assign(changes, { teamId: team, assigneeId: null });
      events.push({ kind: 'ASSIGNED', field: 'teamId', oldValue: row.teamId, newValue: team });
      if (row.assigneeId) {
        events.push({
          kind: 'ASSIGNED',
          field: 'assigneeId',
          oldValue: row.assigneeId,
          newValue: null,
        });
      }
    }
    await this.repo.update(row.id, changes, null, events);
    await this.bus.emit('ticket.changed', {
      ticketId: row.id,
      actorId: null,
      kinds: events.map((e) => e.kind),
    });
  }

  /**
   * Approval flow (docs/04-workflows.md §3): move the request to PENDING (the `pending_approval`
   * status), OPEN (approved) or CANCELLED (rejected), or keep the status (`null`), writing
   * `events` too. `actorId` is the deciding approver, or null for the system. Final tickets
   * are left alone.
   */
  async approvalMove(
    id: string,
    to: 'PENDING' | 'OPEN' | 'CANCELLED' | null,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    const row = await this.repo.find(id);
    if (!row || isFinal(row.statusCategory)) return;
    const status =
      to === null
        ? null
        : to === 'PENDING'
          ? ((await this.repo.listStatuses()).find(
              (s) => s.isActive && s.key === 'pending_approval',
            ) ?? (await this.firstStatus('PENDING')))
          : await this.firstStatus(to);
    const changes: TicketChanges = {};
    const all: EventData[] = [];
    if (status && status.id !== row.statusId) {
      Object.assign(changes, {
        statusId: status.id,
        statusCategory: status.category,
        ...lifecycleStamps(row.statusCategory, status.category, this.now()),
      });
      all.push(await this.statusEvent(row.statusId, status));
    }
    all.push(...events);
    if (all.length === 0) return;
    await this.repo.update(row.id, changes, actorId, all);
    await this.bus.emit('ticket.changed', {
      ticketId: row.id,
      actorId,
      kinds: all.map((e) => e.kind),
      ...(status && status.category !== row.statusCategory
        ? { statusCategory: { from: row.statusCategory, to: status.category } }
        : {}),
    });
  }

  /**
   * One action of an automation rule (docs/04-workflows.md §7), as the system (no actor): the
   * same reference checks as the desk, history written, `ticket.changed` (or `ticket.commented`
   * for a note) published. Closed and merged tickets are left alone (409).
   */
  async automate(id: string, action: AutomationTicketAction): Promise<void> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    if (row.mergedIntoId || isFinal(row.statusCategory)) {
      throw new ConflictError('invalid_status_change', 'The ticket is closed');
    }
    const changes: TicketChanges = {};
    const events: EventData[] = [];
    const field = (name: keyof TicketRow, value: string | null, kind: EventData['kind']) => {
      if (value === row[name]) return;
      Object.assign(changes, { [name]: value });
      events.push({ kind, field: name, oldValue: text(row[name]), newValue: value });
    };
    switch (action.type) {
      case 'setTeam':
        if (action.teamId === row.teamId) return;
        if (!(await this.repo.activeTeamExists(action.teamId))) {
          throw new UnknownReferenceError('teamId');
        }
        field('teamId', action.teamId, 'ASSIGNED');
        // Like an SLA reassignment: the new team picks the assignee.
        field('assigneeId', null, 'ASSIGNED');
        break;
      case 'setAssignee':
        if (!(await this.repo.activeUserIds([action.userId])).size) {
          throw new UnknownReferenceError('userId');
        }
        if (!row.teamId || !(await this.repo.isTeamMember(row.teamId, action.userId))) {
          throw new AppError(400, 'invalid_assignee', 'The assignee is not a member of the team');
        }
        field('assigneeId', action.userId, 'ASSIGNED');
        if (events.length > 0 && row.statusCategory === 'NEW') {
          const open = await this.firstStatus('OPEN');
          Object.assign(changes, { statusId: open.id, statusCategory: open.category });
          events.push(await this.statusEvent(row.statusId, open));
        }
        break;
      case 'setCategory':
        await this.checkReferences({ categoryId: action.categoryId });
        field('categoryId', action.categoryId, 'FIELD_CHANGED');
        break;
      case 'setPriority':
        field('priority', action.priority, 'FIELD_CHANGED');
        break;
      case 'addTag': {
        const event: EventData = { kind: 'FIELD_CHANGED', field: 'tags', newValue: action.tag };
        if (await this.repo.addTag(row.id, action.tag, [event])) events.push(event);
        await this.changed(row.id, events);
        return;
      }
      case 'addWatcher': {
        if (!(await this.repo.activeUserIds([action.userId])).size) {
          throw new UnknownReferenceError('userId');
        }
        const event: EventData = {
          kind: 'FIELD_CHANGED',
          field: 'watchers',
          newValue: action.userId,
        };
        if (await this.repo.addWatcher(row.id, action.userId, [event])) events.push(event);
        await this.changed(row.id, events);
        return;
      }
      case 'addNote': {
        const commentId = await this.repo.createComment(
          row.id,
          {
            authorId: null,
            visibility: 'INTERNAL',
            bodyHtml: sanitizeRichText(action.bodyHtml),
            channel: 'SYSTEM',
          },
          {},
          [],
          [],
        );
        await this.bus.emit('ticket.commented', {
          ticketId: row.id,
          commentId,
          authorId: null,
          visibility: 'INTERNAL',
          fromRequester: false,
          mentionedUserIds: [],
        });
        return;
      }
    }
    if (events.length === 0) return;
    await this.repo.update(row.id, changes, null, events);
    await this.changed(
      row.id,
      events,
      changes.statusCategory ? { from: row.statusCategory, to: changes.statusCategory } : undefined,
    );
  }

  private async changed(
    ticketId: string,
    events: readonly EventData[],
    statusCategory?: { from: StatusCategory; to: StatusCategory },
  ): Promise<void> {
    if (events.length === 0) return;
    await this.bus.emit('ticket.changed', {
      ticketId,
      actorId: null,
      kinds: events.map((e) => e.kind),
      ...(statusCategory ? { statusCategory } : {}),
    });
  }

  async history(id: string, principal: Principal): Promise<TicketEvent[]> {
    await this.requireReadable(id, principal);
    return this.repo.events(id);
  }

  // --- change ---

  async update(id: string, input: UpdateInput, principal: Principal): Promise<void> {
    const row = await this.requireWorkable(id, principal);
    await this.checkReferences(input);
    if (input.onBehalfOfId && !(await this.repo.activeUserIds([input.onBehalfOfId])).size) {
      throw new UnknownReferenceError('onBehalfOfId');
    }
    const changes: TicketChanges = {};
    const events: EventData[] = [];
    const set = <K extends keyof UpdateInput & keyof TicketChanges & keyof TicketRow>(
      field: K,
      value: TicketChanges[K] | undefined,
    ) => {
      if (value === undefined || value === row[field]) return;
      Object.assign(changes, { [field]: value });
      events.push({
        kind: 'FIELD_CHANGED',
        field,
        oldValue: text(row[field]),
        newValue: text(value),
      });
    };
    set('title', input.title);
    set('impact', input.impact);
    set('urgency', input.urgency);
    set('categoryId', input.categoryId);
    set('serviceId', input.serviceId);
    set('locationId', input.locationId);
    set('onBehalfOfId', input.onBehalfOfId);
    set('isMajorIncident', input.isMajorIncident);
    if (changes.onBehalfOfId !== undefined) Object.assign(changes, IDENTITY_CLEARED);
    if (input.descriptionHtml !== undefined) {
      // History notes that the text changed; the old text is not copied (it can be long).
      changes.descriptionHtml = sanitizeRichText(input.descriptionHtml);
      events.push({ kind: 'FIELD_CHANGED', field: 'descriptionHtml' });
    }
    // Impact or urgency moved: follow the matrix unless an agent set the priority by hand.
    if ((changes.impact || changes.urgency) && row.priorityOverrideReason === null) {
      const priority = await this.matrixPriority(
        changes.impact ?? row.impact,
        changes.urgency ?? row.urgency,
      );
      if (priority !== row.priority) {
        changes.priority = priority;
        events.push({
          kind: 'FIELD_CHANGED',
          field: 'priority',
          oldValue: row.priority,
          newValue: priority,
        });
      }
    }
    await this.apply(row, changes, principal, events);
  }

  async setPriority(
    id: string,
    input: z.infer<typeof ticketPrioritySchema>,
    principal: Principal,
  ): Promise<void> {
    const row = await this.requireWorkable(id, principal);
    if (input.priority === null) {
      const priority = await this.matrixPriority(row.impact, row.urgency);
      await this.apply(row, { priority, priorityOverrideReason: null }, principal, [
        { kind: 'FIELD_CHANGED', field: 'priority', oldValue: row.priority, newValue: priority },
      ]);
      return;
    }
    await this.apply(
      row,
      { priority: input.priority, priorityOverrideReason: input.reason },
      principal,
      [
        {
          kind: 'PRIORITY_OVERRIDDEN',
          field: 'priority',
          oldValue: row.priority,
          newValue: input.priority,
        },
        {
          kind: 'FIELD_CHANGED',
          field: 'priorityOverrideReason',
          oldValue: row.priorityOverrideReason,
          newValue: input.reason,
        },
      ],
    );
  }

  async assign(
    id: string,
    input: z.infer<typeof ticketAssignSchema>,
    principal: Principal,
  ): Promise<void> {
    const row = await this.requireWorkable(id, principal);
    if (
      input.teamId &&
      input.teamId !== row.teamId &&
      !(await this.repo.activeTeamExists(input.teamId))
    ) {
      throw new UnknownReferenceError('teamId');
    }
    await this.checkAssignment(principal, input.teamId, input.assigneeId, row.assigneeId);
    const changes: TicketChanges = {};
    const events: EventData[] = [];
    if (input.teamId !== row.teamId) {
      changes.teamId = input.teamId;
      events.push({
        kind: 'ASSIGNED',
        field: 'teamId',
        oldValue: row.teamId,
        newValue: input.teamId,
      });
    }
    if (input.assigneeId !== row.assigneeId) {
      changes.assigneeId = input.assigneeId;
      events.push({
        kind: 'ASSIGNED',
        field: 'assigneeId',
        oldValue: row.assigneeId,
        newValue: input.assigneeId,
      });
    }
    // NEW → OPEN when someone takes it (docs/04-workflows.md §1).
    if (input.assigneeId && row.statusCategory === 'NEW') {
      const open = await this.firstStatus('OPEN');
      Object.assign(changes, { statusId: open.id, statusCategory: open.category });
      events.push(await this.statusEvent(row.statusId, open));
    }
    await this.apply(row, changes, principal, events);
  }

  async changeStatus(
    id: string,
    input: z.infer<typeof ticketStatusChangeSchema>,
    principal: Principal,
  ): Promise<void> {
    const row = await this.requireWorkable(id, principal, { allowFinal: true });
    const status = await this.repo.findStatus(input.statusId);
    if (!status?.isActive) throw new UnknownReferenceError('statusId');
    if (status.id === row.statusId) return;
    // The approval chain decides when the request goes on; the desk may only cancel it.
    if (status.category !== 'CANCELLED' && (await this.repo.hasPendingApprovals(row.id))) {
      throw new ConflictError('approval_pending', 'The request is waiting for approval');
    }
    if (!canMove(row.statusCategory, status.category)) {
      throw new ConflictError(
        'invalid_status_change',
        `Cannot move from ${row.statusCategory} to ${status.category}`,
      );
    }
    if (
      status.category === 'RESOLVED' &&
      row.statusCategory !== 'RESOLVED' &&
      !row.identityVerifiedAt &&
      (await this.needsIdentity(row))
    ) {
      throw new ConflictError('identity_check_required', 'Verify the identity before resolving');
    }
    if (status.category === 'RESOLVED' || status.category === 'CLOSED') {
      for (const check of this.closeChecks) await check(row.id);
    }
    const changes: TicketChanges = {
      statusId: status.id,
      statusCategory: status.category,
      ...lifecycleStamps(row.statusCategory, status.category, this.now()),
    };
    const events: EventData[] = [await this.statusEvent(row.statusId, status)];
    if (status.category === 'RESOLVED' && row.statusCategory !== 'RESOLVED') {
      const { resolutionCode, resolutionNote } = await this.resolution(input);
      Object.assign(changes, { resolutionCode, resolutionNote });
      if (resolutionCode) {
        events.push({ kind: 'FIELD_CHANGED', field: 'resolutionCode', newValue: resolutionCode });
      }
    } else if (row.statusCategory === 'RESOLVED' && status.category !== 'CLOSED') {
      // Reopened: the old resolution no longer holds (history keeps it).
      Object.assign(changes, { resolutionCode: null, resolutionNote: null, ...IDENTITY_CLEARED });
    }
    await this.apply(row, changes, principal, events, {
      from: row.statusCategory,
      to: status.category,
    });
  }

  /** The agent confirmed who is asking (FR-TKT-12): history and audit log keep every check. */
  async verifyIdentity(
    id: string,
    { method }: z.infer<typeof ticketIdentitySchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<void> {
    const row = await this.requireWorkable(id, principal);
    if (!(await this.settings.get('security.identityCheck.methods')).includes(method)) {
      throw new AppError(400, 'invalid_identity_method', 'Pick a method from the list');
    }
    await this.apply(
      row,
      {
        identityMethod: method,
        identityVerifiedAt: this.now(),
        identityVerifiedById: principal.userId,
      },
      principal,
      [{ kind: 'IDENTITY_VERIFIED', newValue: method }],
    );
    await this.audit.record({
      action: 'ticket.identity_verified',
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Ticket',
      entityId: row.id,
      details: { number: row.number, method },
    });
  }

  /** The check is on and the ticket's category asks for it (ADR-012). */
  private async needsIdentity(row: TicketRow): Promise<boolean> {
    return (
      row.categoryId !== null &&
      (await this.settings.get('security.identityCheck.enabled')) &&
      (await this.repo.categoryNeedsIdentity(row.categoryId))
    );
  }

  /**
   * The same change on many tickets (agent workspace). Each ticket goes through the normal rules
   * and history on its own; refusals are reported per id with their error code.
   */
  async bulk(
    input: z.infer<typeof ticketBulkSchema>,
    principal: Principal,
  ): Promise<TicketBulkResult> {
    const results: TicketBulkResult['results'] = [];
    const { action } = input;
    for (const id of new Set(input.ids)) {
      try {
        if (action.kind === 'assign') {
          // No team given: keep the ticket's own (a missing ticket fails in assign as 404).
          const teamId =
            action.teamId !== undefined
              ? action.teamId
              : ((await this.repo.find(id))?.teamId ?? null);
          await this.assign(id, { teamId, assigneeId: action.assigneeId }, principal);
        } else if (action.kind === 'status') {
          await this.changeStatus(
            id,
            {
              statusId: action.statusId,
              resolutionCode: action.resolutionCode,
              resolutionNote: action.resolutionNote,
            },
            principal,
          );
        } else {
          await this.setPriority(
            id,
            { priority: action.priority, reason: action.reason },
            principal,
          );
        }
        results.push({ id, ok: true, code: null });
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        results.push({ id, ok: false, code: error.code });
      }
    }
    return { results };
  }

  /** Incident ↔ service request (FR-TKT-5). The number stays, so links and emails still match. */
  async convert(id: string, type: TicketType, principal: Principal): Promise<void> {
    const row = await this.requireWorkable(id, principal);
    if (type === row.type) return;
    await this.apply(row, { type }, principal, [
      { kind: 'TYPE_CHANGED', field: 'type', oldValue: row.type, newValue: type },
    ]);
  }

  /** Close `id` as a duplicate of `targetId` (FR-TKT-5). */
  async merge(id: string, targetId: string, principal: Principal): Promise<void> {
    if (id === targetId)
      throw new ConflictError('invalid_merge', 'A ticket cannot merge into itself');
    const source = await this.requireWorkable(id, principal);
    const target = await this.requireWorkable(targetId, principal);
    if (isFinal(target.statusCategory)) {
      throw new ConflictError('invalid_merge', 'The target ticket is closed');
    }
    const closed = await this.firstStatus('CLOSED');
    const events: EventData[] = [
      { kind: 'MERGED_INTO', newValue: target.number },
      await this.statusEvent(source.statusId, closed),
    ];
    await this.repo.merge(
      source,
      target,
      {
        mergedIntoId: target.id,
        statusId: closed.id,
        statusCategory: closed.category,
        ...lifecycleStamps(source.statusCategory, closed.category, this.now()),
      },
      principal.userId,
      events,
    );
    await this.bus.emit('ticket.changed', {
      ticketId: source.id,
      actorId: principal.userId,
      kinds: events.map((e) => e.kind),
      statusCategory: { from: source.statusCategory, to: closed.category },
    });
    await this.bus.emit('ticket.changed', {
      ticketId: target.id,
      actorId: principal.userId,
      kinds: ['MERGED_FROM'],
    });
  }

  async link(
    id: string,
    input: z.infer<typeof ticketLinkCreateSchema>,
    principal: Principal,
  ): Promise<{ id: string }> {
    if (id === input.toTicketId) {
      throw new ConflictError('invalid_merge', 'A ticket cannot link to itself');
    }
    const from = await this.requireWorkable(id, principal, { allowFinal: true });
    const to = await this.requireReadable(input.toTicketId, principal);
    if (await this.repo.linkExists(from.id, to.id, input.kind)) {
      throw new ConflictError('link_exists', 'These tickets are already linked');
    }
    const linkId = await this.repo.createLink(from, to, input.kind, principal.userId);
    for (const ticketId of [from.id, to.id]) {
      await this.bus.emit('ticket.changed', {
        ticketId,
        actorId: principal.userId,
        kinds: ['LINKED'],
      });
    }
    return { id: linkId };
  }

  async unlink(id: string, linkId: string, principal: Principal): Promise<void> {
    await this.requireWorkable(id, principal, { allowFinal: true });
    const link = await this.repo.findLink(linkId);
    if (!link || (link.fromTicketId !== id && link.toTicketId !== id)) throw new NotFoundError();
    const [from, to] = await Promise.all([
      this.repo.find(link.fromTicketId),
      this.repo.find(link.toTicketId),
    ]);
    if (!from || !to) throw new NotFoundError();
    await this.repo.deleteLink(link, from, to, principal.userId);
    for (const ticketId of [from.id, to.id]) {
      await this.bus.emit('ticket.changed', {
        ticketId,
        actorId: principal.userId,
        kinds: ['UNLINKED'],
      });
    }
  }

  /** Parent/child (FR-TKT-5); `null` detaches. */
  async setParent(id: string, parentId: string | null, principal: Principal): Promise<void> {
    const row = await this.requireWorkable(id, principal, { allowFinal: true });
    if (parentId === row.parentId) return;
    let parentNumber: string | null = null;
    if (parentId) {
      const parent = await this.requireReadable(parentId, principal);
      if (parent.mergedIntoId || (await this.repo.ancestors(parent.id)).includes(row.id)) {
        throw new ConflictError('invalid_parent', 'This parent would create a loop');
      }
      parentNumber = parent.number;
    }
    const oldParent = row.parentId ? await this.repo.find(row.parentId) : null;
    await this.apply(row, { parentId }, principal, [
      { kind: 'PARENT_CHANGED', oldValue: oldParent?.number ?? null, newValue: parentNumber },
    ]);
  }

  // --- requester actions (portal, FR-PRT-4) ---

  /**
   * What the requester side may do on its own ticket, without work permission:
   * `cancel` (NEW / OPEN / PENDING → CANCELLED), `accept` the solution (RESOLVED → CLOSED) and
   * `reopen` (RESOLVED → OPEN within `tickets.reopenDays` of resolving).
   */
  async requesterMove(
    id: string,
    action: 'cancel' | 'accept' | 'reopen',
    principal: Principal,
  ): Promise<void> {
    const row = await this.requireOwnTicket(id, principal);
    const from = row.statusCategory;
    let to: StatusCategory;
    if (action === 'cancel' && (from === 'NEW' || from === 'OPEN' || from === 'PENDING')) {
      to = 'CANCELLED';
    } else if (action === 'accept' && from === 'RESOLVED') {
      to = 'CLOSED';
    } else if (action === 'reopen' && from === 'RESOLVED') {
      const days = await this.settings.get('tickets.reopenDays');
      const resolvedAt = row.resolvedAt ?? this.now();
      if (this.now().getTime() - resolvedAt.getTime() > days * 86_400_000) {
        throw new ConflictError(
          'reopen_expired',
          'This ticket was resolved too long ago to reopen',
        );
      }
      to = 'OPEN';
    } else {
      throw new ConflictError('invalid_status_change', `Cannot ${action} a ${from} ticket`);
    }
    const status = await this.firstStatus(to);
    const changes: TicketChanges = {
      statusId: status.id,
      statusCategory: status.category,
      ...lifecycleStamps(from, to, this.now()),
      ...(to === 'OPEN' ? { resolutionCode: null, resolutionNote: null, ...IDENTITY_CLEARED } : {}),
    };
    await this.apply(row, changes, principal, [await this.statusEvent(row.statusId, status)], {
      from,
      to,
    });
  }

  /** CSAT once per ticket, by the requester side, after it is resolved. */
  async answerSurvey(
    id: string,
    answer: { rating: number; comment: string | null },
    principal: Principal,
  ): Promise<void> {
    const row = await this.requireOwnTicket(id, principal);
    if (row.statusCategory !== 'RESOLVED' && row.statusCategory !== 'CLOSED') {
      throw new ConflictError('invalid_status_change', 'Rate the ticket once it is resolved');
    }
    if (await this.repo.surveyAnswered(row.id)) {
      throw new ConflictError('survey_done', 'You have already rated this ticket');
    }
    await this.repo.answerSurvey(row.id, row.requesterId, answer, this.now());
  }

  /** Visible (else 404), the caller's own ticket (else 403), not merged. */
  private async requireOwnTicket(id: string, principal: Principal): Promise<TicketRow> {
    const row = await this.requireReadable(id, principal);
    if (principal.userId !== row.requesterId && principal.userId !== row.onBehalfOfId) {
      throw new ForbiddenError();
    }
    if (row.mergedIntoId) {
      throw new ConflictError('ticket_merged', 'This ticket was merged into another ticket');
    }
    return row;
  }

  // --- helpers ---

  /** The row, if the caller may see it (404 otherwise, so ids do not leak). */
  async requireReadable(id: string, principal: Principal): Promise<TicketRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    principal.assertCanReach('ticket.read', ownership(row));
    return row;
  }

  /** The row, if the caller may change it: visible (else 404), workable (else 403), not merged. */
  async requireWorkable(
    id: string,
    principal: Principal,
    options: { allowFinal?: boolean } = {},
  ): Promise<TicketRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    const owner = ownership(row);
    if (!principal.canReach('ticket.read', owner) && !principal.canReach('ticket.update', owner)) {
      throw new NotFoundError();
    }
    if (!principal.canReach('ticket.update', owner)) throw new ForbiddenError();
    if (row.mergedIntoId) {
      throw new ConflictError('ticket_merged', 'This ticket was merged into another ticket');
    }
    if (!options.allowFinal && isFinal(row.statusCategory)) {
      throw new ConflictError('invalid_status_change', 'The ticket is closed');
    }
    return row;
  }

  /**
   * Who may be assigned (FR-TKT-5): the assignee must be an active member of the team when one is
   * set. Taking a ticket yourself or keeping the current assignee needs no assign permission;
   * assigning someone else needs `ticket.assign.all`, or `ticket.assign.team` within your teams.
   */
  private async checkAssignment(
    principal: Principal,
    teamId: string | null,
    assigneeId: string | null,
    currentAssigneeId: string | null,
  ): Promise<void> {
    if (!assigneeId) return;
    if (!(await this.repo.activeUserIds([assigneeId])).size) {
      throw new UnknownReferenceError('assigneeId');
    }
    if (teamId && !(await this.repo.isTeamMember(teamId, assigneeId))) {
      throw new AppError(400, 'invalid_assignee', 'The assignee is not a member of the team');
    }
    if (assigneeId === principal.userId || assigneeId === currentAssigneeId) return;
    const scope = principal.scope('ticket.assign');
    if (scope === 'all') return;
    if (scope === 'team' && teamId && principal.teamIds.includes(teamId)) return;
    throw new ForbiddenError();
  }

  private async checkReferences(input: {
    categoryId?: string | null | undefined;
    serviceId?: string | null | undefined;
    locationId?: string | null | undefined;
  }): Promise<void> {
    if (input.categoryId && !(await this.repo.categoryExists(input.categoryId))) {
      throw new UnknownReferenceError('categoryId');
    }
    if (input.serviceId && !(await this.repo.serviceExists(input.serviceId))) {
      throw new UnknownReferenceError('serviceId');
    }
    if (input.locationId && !(await this.repo.locationExists(input.locationId))) {
      throw new UnknownReferenceError('locationId');
    }
  }

  private async resolution(
    input: z.infer<typeof ticketStatusChangeSchema>,
  ): Promise<{ resolutionCode: string | null; resolutionNote: string | null }> {
    const codes = await this.settings.get('tickets.resolution.codes');
    const required = await this.settings.get('tickets.resolution.required');
    const code = input.resolutionCode ?? null;
    if ((required && (!code || !input.resolutionNote)) || (code && !codes.includes(code))) {
      throw new AppError(
        400,
        'resolution_required',
        'A valid resolution code and note are needed',
        {
          codes,
        },
      );
    }
    return { resolutionCode: code, resolutionNote: input.resolutionNote ?? null };
  }

  private async defaultNewStatus(): Promise<TicketStatus> {
    const statuses = (await this.repo.listStatuses()).filter((s) => s.isActive);
    const status =
      statuses.find((s) => s.isDefault && s.category === 'NEW') ??
      statuses.find((s) => s.category === 'NEW');
    if (!status) throw new Error('No active NEW status: run the seed');
    return status;
  }

  async firstStatus(category: StatusCategory): Promise<TicketStatus> {
    const status = (await this.repo.listStatuses()).find(
      (s) => s.isActive && s.category === category,
    );
    if (!status) throw new Error(`No active ${category} status: run the seed`);
    return status;
  }

  async statusEvent(fromId: string, to: TicketStatus): Promise<EventData> {
    const from = await this.repo.findStatus(fromId);
    return {
      kind: 'STATUS_CHANGED',
      field: 'status',
      oldValue: from?.key ?? fromId,
      newValue: to.key,
    };
  }

  private async matrixPriority(
    impact: TicketRow['impact'],
    urgency: TicketRow['urgency'],
  ): Promise<Priority> {
    return this.priorities.priorityFor(impact, urgency);
  }

  private async apply(
    row: TicketRow,
    changes: TicketChanges,
    principal: Principal,
    events: readonly EventData[],
    statusCategory?: { from: StatusCategory; to: StatusCategory },
  ): Promise<void> {
    if (events.length === 0) return;
    await this.repo.update(row.id, changes, principal.userId, events);
    await this.bus.emit('ticket.changed', {
      ticketId: row.id,
      actorId: principal.userId,
      kinds: events.map((e) => e.kind),
      ...(statusCategory ? { statusCategory } : {}),
    });
  }
}

/** Row ownership of a ticket for scope checks (requester, on-behalf-of, assignee, team). */
export function ownership(row: TicketRow) {
  return {
    userIds: [row.requesterId, row.onBehalfOfId, row.assigneeId],
    teamIds: [row.teamId],
  };
}

function text(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}
