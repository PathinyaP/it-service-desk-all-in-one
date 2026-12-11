import {
  BaseRepository,
  CounterRepository,
  notDeleted,
  type Database,
  type DbTx,
} from '@itdesk/db';
import type {
  Impact,
  Priority,
  StatusCategory,
  TicketDetail,
  TicketEvent,
  TicketEventKind,
  TicketStatus,
  TicketSummary,
  TicketType,
  Urgency,
} from '@itdesk/shared';

/** The columns the service needs to check access and rules. */
export interface TicketRow {
  id: string;
  number: string;
  type: TicketType;
  title: string;
  statusId: string;
  statusCategory: StatusCategory;
  impact: Impact;
  urgency: Urgency;
  priority: Priority;
  priorityOverrideReason: string | null;
  requesterId: string;
  onBehalfOfId: string | null;
  assigneeId: string | null;
  teamId: string | null;
  categoryId: string | null;
  serviceId: string | null;
  locationId: string | null;
  isMajorIncident: boolean;
  parentId: string | null;
  mergedIntoId: string | null;
  firstRespondedAt: Date | null;
  resolvedAt: Date | null;
  identityVerifiedAt: Date | null;
}

export type SlaFacts = TicketRow & { createdAt: Date; requesterIsVip: boolean };

/** One history row to write (`TicketEvent`). */
export interface EventData {
  kind: TicketEventKind;
  field?: string;
  oldValue?: string | null;
  newValue?: string | null;
}

export interface NewTicket {
  type: TicketType;
  title: string;
  descriptionHtml: string;
  statusId: string;
  statusCategory: StatusCategory;
  impact: Impact;
  urgency: Urgency;
  priority: Priority;
  source: string;
  requesterId: string;
  onBehalfOfId: string | null;
  assigneeId: string | null;
  teamId: string | null;
  categoryId: string | null;
  serviceId: string | null;
  locationId: string | null;
  catalogItemId?: string | null;
  /** Catalogue form answers (JSON text). */
  formAnswers?: string | null;
  /** Message-ID of the email that opened the ticket (threading of replies). */
  emailThreadKey?: string | null;
}

/** Column changes; `undefined` keeps a column. */
export type TicketChanges = Partial<{
  type: TicketType;
  title: string;
  descriptionHtml: string;
  statusId: string;
  statusCategory: StatusCategory;
  impact: Impact;
  urgency: Urgency;
  priority: Priority;
  priorityOverrideReason: string | null;
  onBehalfOfId: string | null;
  assigneeId: string | null;
  teamId: string | null;
  categoryId: string | null;
  serviceId: string | null;
  locationId: string | null;
  isMajorIncident: boolean;
  firstRespondedAt: Date;
  resolvedAt: Date | null;
  closedAt: Date | null;
  resolutionCode: string | null;
  resolutionNote: string | null;
  parentId: string | null;
  mergedIntoId: string | null;
  identityMethod: string | null;
  identityVerifiedAt: Date | null;
  identityVerifiedById: string | null;
}>;

export interface CommentRow {
  id: string;
  visibility: 'PUBLIC' | 'INTERNAL';
  bodyHtml: string;
  author: { id: string; displayName: string } | null;
  channel: string;
  createdAt: Date;
  editedAt: Date | null;
}

/** Who may be listed: `all`, or rows touching these users / teams. */
export type ListScope =
  { kind: 'all' } | { kind: 'rows'; userId: string; teamIds: readonly string[] };

export interface TicketFilter {
  search?: string | undefined;
  statusCategories?: readonly StatusCategory[] | undefined;
  type?: TicketType | undefined;
  priorities?: readonly Priority[] | undefined;
  teamId?: string | undefined;
  /** `null` = unassigned. */
  assigneeId?: string | null | undefined;
  requesterId?: string | undefined;
  skip: number;
  take: number;
}

const rowSelect = {
  id: true,
  number: true,
  type: true,
  title: true,
  statusId: true,
  statusCategory: true,
  impact: true,
  urgency: true,
  priority: true,
  priorityOverrideReason: true,
  requesterId: true,
  onBehalfOfId: true,
  assigneeId: true,
  teamId: true,
  categoryId: true,
  serviceId: true,
  locationId: true,
  isMajorIncident: true,
  parentId: true,
  mergedIntoId: true,
  firstRespondedAt: true,
  resolvedAt: true,
  identityVerifiedAt: true,
} as const;

const person = { select: { id: true, displayName: true } } as const;
const ref = { select: { id: true, number: true, title: true } } as const;

const summarySelect = {
  id: true,
  number: true,
  type: true,
  title: true,
  priority: true,
  teamId: true,
  categoryId: true,
  isMajorIncident: true,
  createdAt: true,
  updatedAt: true,
  status: { select: { id: true, key: true, label: true, category: true } },
  requester: person,
  assignee: person,
  team: { select: { name: true } },
} as const;

/** Tickets, statuses, history and links. Only `modules/tickets` uses it. */
export class TicketRepository extends BaseRepository {
  private readonly counters: CounterRepository;

  constructor(database: Database) {
    super(database);
    this.counters = new CounterRepository(database);
  }

  // --- statuses & priority ---

  async listStatuses(): Promise<TicketStatus[]> {
    const rows = await this.db.status.findMany({ orderBy: { sortOrder: 'asc' } });
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      label: r.label,
      category: r.category as StatusCategory,
      sortOrder: r.sortOrder,
      isDefault: r.isDefault,
      isActive: r.isActive,
    }));
  }

  async findStatus(id: string): Promise<TicketStatus | null> {
    return (await this.listStatuses()).find((s) => s.id === id) ?? null;
  }

  async createStatus(data: {
    key: string;
    label: string;
    category: StatusCategory;
    isActive: boolean;
    sortOrder: number;
  }): Promise<string> {
    const id = this.newId();
    await this.db.status.create({ data: { id, ...data, isDefault: false } });
    return id;
  }

  async updateStatus(
    id: string,
    data: { label: string; category: StatusCategory; isActive: boolean },
  ): Promise<void> {
    await this.db.status.update({ where: { id }, data });
  }

  /** Make `id` the only default status. */
  async setDefaultStatus(id: string): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.status.updateMany({ where: { id: { not: id } }, data: { isDefault: false } });
      await tx.status.update({ where: { id }, data: { isDefault: true } });
    });
  }

  async reorderStatuses(ids: readonly string[]): Promise<void> {
    await this.transaction(async (tx) => {
      for (const [index, id] of ids.entries()) {
        await tx.status.update({ where: { id }, data: { sortOrder: (index + 1) * 10 } });
      }
    });
  }

  async statusInUse(id: string): Promise<boolean> {
    return (await this.db.ticket.count({ where: { statusId: id } })) > 0;
  }

  async deleteStatus(id: string): Promise<void> {
    await this.db.status.delete({ where: { id } });
  }

  async statusKeyTaken(key: string): Promise<boolean> {
    return (await this.db.status.count({ where: { key } })) > 0;
  }

  // --- references (other modules' rows, by id only) ---

  async activeUserIds(ids: readonly (string | null)[]): Promise<Set<string>> {
    const wanted = [...new Set(ids.filter((i): i is string => i !== null))];
    if (wanted.length === 0) return new Set();
    const rows = await this.db.user.findMany({
      where: { id: { in: wanted }, isActive: true, ...notDeleted },
      select: { id: true },
    });
    return new Set(rows.map((r) => r.id));
  }

  async activeTeamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  /** The ticket waits for an approval decision (approvals module rows, read by ticket id). */
  async hasPendingApprovals(ticketId: string): Promise<boolean> {
    return (await this.db.approval.count({ where: { ticketId, status: 'PENDING' } })) > 0;
  }

  async isTeamMember(teamId: string, userId: string): Promise<boolean> {
    return (await this.db.teamMember.count({ where: { teamId, userId } })) > 0;
  }

  async categoryExists(id: string): Promise<boolean> {
    return (await this.db.category.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  /** "Identity check required" of the category, also when it is inactive by now. */
  async categoryNeedsIdentity(id: string): Promise<boolean> {
    return (await this.db.category.count({ where: { id, identityCheckRequired: true } })) > 0;
  }

  async serviceExists(id: string): Promise<boolean> {
    return (await this.db.service.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  async locationExists(id: string): Promise<boolean> {
    return (await this.db.location.count({ where: { id, ...notDeleted } })) > 0;
  }

  // --- tickets ---

  /**
   * Insert with the next number for its type and year. The counter is taken inside the same
   * transaction, so a failed insert does not burn a number.
   */
  async create(
    data: NewTicket,
    counterKey: string,
    numberFor: (sequence: number) => string,
    actorId: string,
  ): Promise<{ id: string; number: string }> {
    const id = this.newId();
    return this.transaction(async (tx) => {
      const number = numberFor(await this.counters.nextInTransaction(tx, counterKey));
      await tx.ticket.create({ data: { id, number, ...data } });
      await this.writeEvents(tx, id, actorId, [{ kind: 'CREATED', newValue: number }]);
      return { id, number };
    });
  }

  async find(id: string): Promise<TicketRow | null> {
    const row = await this.db.ticket.findFirst({ where: { id, ...notDeleted }, select: rowSelect });
    return row as TicketRow | null;
  }

  /** What SLA policies match on and clocks follow (FR-SLA-2). */
  async slaFacts(id: string): Promise<SlaFacts | null> {
    const row = await this.db.ticket.findFirst({
      where: { id, ...notDeleted },
      select: { ...rowSelect, createdAt: true, requester: { select: { isVip: true } } },
    });
    if (!row) return null;
    const { requester, ...rest } = row;
    return { ...(rest as TicketRow & { createdAt: Date }), requesterIsVip: requester.isVip };
  }

  async findByIds(ids: readonly string[]): Promise<TicketRow[]> {
    const rows = await this.db.ticket.findMany({
      where: { id: { in: [...ids] }, ...notDeleted },
      select: rowSelect,
    });
    return rows as TicketRow[];
  }

  /** Change columns and write their history rows together. */
  async update(
    id: string,
    changes: TicketChanges,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.ticket.update({ where: { id }, data: changes });
      await this.writeEvents(tx, id, actorId, events);
    });
  }

  /** Close `source` as a duplicate of `target`: both get history, plus a DUPLICATE link. */
  async merge(
    source: TicketRow,
    target: TicketRow,
    changes: TicketChanges,
    actorId: string,
    sourceEvents: readonly EventData[],
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.ticket.update({ where: { id: source.id }, data: changes });
      await this.writeEvents(tx, source.id, actorId, sourceEvents);
      await this.writeEvents(tx, target.id, actorId, [
        { kind: 'MERGED_FROM', newValue: source.number },
      ]);
      const exists = await tx.ticketLink.findFirst({
        where: { fromTicketId: source.id, toTicketId: target.id, kind: 'DUPLICATE' },
      });
      if (!exists) {
        await tx.ticketLink.create({
          data: {
            id: this.newId(),
            fromTicketId: source.id,
            toTicketId: target.id,
            kind: 'DUPLICATE',
            createdById: actorId,
          },
        });
      }
    });
  }

  /** Who verified the requester's identity, how and when; null when nobody did. */
  async identityVerification(
    id: string,
  ): Promise<NonNullable<TicketDetail['identityCheck']>['verified']> {
    const row = await this.db.ticket.findUnique({
      where: { id },
      select: { identityMethod: true, identityVerifiedAt: true, identityVerifiedById: true },
    });
    if (!row?.identityMethod || !row.identityVerifiedAt) return null;
    const by = row.identityVerifiedById
      ? await this.db.user.findFirst({ where: { id: row.identityVerifiedById }, ...person })
      : null;
    return { method: row.identityMethod, at: row.identityVerifiedAt.toISOString(), by };
  }

  async detail(id: string): Promise<Omit<TicketDetail, 'attachments' | 'identityCheck'> | null> {
    const row = await this.db.ticket.findFirst({
      where: { id, ...notDeleted },
      select: {
        ...summarySelect,
        descriptionHtml: true,
        impact: true,
        urgency: true,
        priorityOverrideReason: true,
        source: true,
        serviceId: true,
        locationId: true,
        onBehalfOfId: true,
        firstRespondedAt: true,
        resolvedAt: true,
        closedAt: true,
        resolutionCode: true,
        resolutionNote: true,
        parent: ref,
        children: { where: notDeleted, orderBy: { createdAt: 'asc' }, ...ref },
        mergedInto: ref,
        linksFrom: { select: { id: true, kind: true, toTicket: ref } },
        linksTo: { select: { id: true, kind: true, fromTicket: ref } },
        watchers: { select: { userId: true } },
      },
    });
    if (!row) return null;
    const survey = await this.db.survey.findUnique({ where: { ticketId: id } });
    const onBehalfOf = row.onBehalfOfId
      ? await this.db.user.findFirst({ where: { id: row.onBehalfOfId }, ...person })
      : null;
    const { linksFrom, linksTo, watchers, firstRespondedAt, resolvedAt, closedAt, ...rest } = row;
    return {
      ...toSummary(rest),
      descriptionHtml: rest.descriptionHtml,
      impact: rest.impact as Impact,
      urgency: rest.urgency as Urgency,
      priorityOverrideReason: rest.priorityOverrideReason,
      source: rest.source as TicketDetail['source'],
      onBehalfOf,
      serviceId: rest.serviceId,
      locationId: rest.locationId,
      firstRespondedAt: firstRespondedAt?.toISOString() ?? null,
      resolvedAt: resolvedAt?.toISOString() ?? null,
      closedAt: closedAt?.toISOString() ?? null,
      resolutionCode: rest.resolutionCode,
      resolutionNote: rest.resolutionNote,
      parent: rest.parent,
      children: rest.children,
      mergedInto: rest.mergedInto,
      watcherIds: watchers.map((w) => w.userId),
      survey:
        survey?.rating && survey.respondedAt
          ? {
              rating: survey.rating,
              comment: survey.comment,
              respondedAt: survey.respondedAt.toISOString(),
            }
          : null,
      links: [
        ...linksFrom.map((l) => ({
          id: l.id,
          kind: l.kind as TicketDetail['links'][number]['kind'],
          direction: 'out' as const,
          ticket: l.toTicket,
        })),
        ...linksTo.map((l) => ({
          id: l.id,
          kind: l.kind as TicketDetail['links'][number]['kind'],
          direction: 'in' as const,
          ticket: l.fromTicket,
        })),
      ],
    };
  }

  async list(
    filter: TicketFilter,
    scope: ListScope,
  ): Promise<{ items: TicketSummary[]; total: number }> {
    const and: object[] = [notDeleted];
    if (scope.kind === 'rows') {
      and.push({
        OR: [
          { requesterId: scope.userId },
          { onBehalfOfId: scope.userId },
          { assigneeId: scope.userId },
          ...(scope.teamIds.length > 0 ? [{ teamId: { in: [...scope.teamIds] } }] : []),
        ],
      });
    }
    if (filter.search) and.push(this.search(['title', 'number'], filter.search));
    if (filter.statusCategories?.length) {
      and.push({ statusCategory: { in: [...filter.statusCategories] } });
    }
    if (filter.type) and.push({ type: filter.type });
    if (filter.priorities?.length) and.push({ priority: { in: [...filter.priorities] } });
    if (filter.teamId) and.push({ teamId: filter.teamId });
    if (filter.assigneeId !== undefined) and.push({ assigneeId: filter.assigneeId });
    if (filter.requesterId) and.push({ requesterId: filter.requesterId });
    const where = { AND: and };
    const [rows, total] = await Promise.all([
      this.db.ticket.findMany({
        where,
        select: summarySelect,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: filter.skip,
        take: filter.take,
      }),
      this.db.ticket.count({ where }),
    ]);
    return { items: rows.map(toSummary), total };
  }

  async events(ticketId: string): Promise<TicketEvent[]> {
    const rows = await this.db.ticketEvent.findMany({
      where: { ticketId },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const actors = await this.db.user.findMany({
      where: { id: { in: [...new Set(rows.flatMap((r) => (r.actorId ? [r.actorId] : [])))] } },
      ...person,
    });
    const byId = new Map(actors.map((a) => [a.id, a]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as TicketEventKind,
      actor: r.actorId ? (byId.get(r.actorId) ?? null) : null,
      field: r.field,
      oldValue: r.oldValue,
      newValue: r.newValue,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  /** Parent chain of a ticket, itself first (to refuse cycles). */
  async ancestors(id: string): Promise<string[]> {
    const chain: string[] = [];
    let current: string | null = id;
    while (current && chain.length < 100) {
      chain.push(current);
      const row: { parentId: string | null } | null = await this.db.ticket.findFirst({
        where: { id: current },
        select: { parentId: true },
      });
      current = row?.parentId ?? null;
    }
    return chain;
  }

  // --- comments & watchers ---

  async comments(ticketId: string, includeInternal: boolean): Promise<CommentRow[]> {
    const rows = await this.db.ticketComment.findMany({
      where: {
        ticketId,
        ...notDeleted,
        ...(includeInternal ? {} : { visibility: 'PUBLIC' }),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const authorIds = [...new Set(rows.flatMap((r) => (r.authorId ? [r.authorId] : [])))];
    const authors = await this.db.user.findMany({ where: { id: { in: authorIds } }, ...person });
    const byId = new Map(authors.map((a) => [a.id, a]));
    return rows.map((r) => ({
      id: r.id,
      visibility: r.visibility as CommentRow['visibility'],
      bodyHtml: r.bodyHtml,
      author: r.authorId ? (byId.get(r.authorId) ?? null) : null,
      channel: r.channel,
      createdAt: r.createdAt,
      editedAt: r.editedAt,
    }));
  }

  findComment(id: string): Promise<{ id: string; ticketId: string; visibility: string } | null> {
    return this.db.ticketComment.findFirst({
      where: { id, ...notDeleted },
      select: { id: true, ticketId: true, visibility: true },
    });
  }

  /**
   * Insert a comment and, in the same transaction, the ticket changes it causes (first response,
   * status moves) with their history, plus new watchers (mentioned users).
   */
  async createComment(
    ticketId: string,
    comment: {
      authorId: string | null;
      visibility: string;
      bodyHtml: string;
      channel: string;
      externalId?: string | null;
    },
    changes: TicketChanges,
    events: readonly EventData[],
    watcherIds: readonly string[],
  ): Promise<string> {
    const id = this.newId();
    await this.transaction(async (tx) => {
      await tx.ticketComment.create({ data: { id, ticketId, ...comment } });
      // Touch updatedAt even without field changes, so lists sort by activity.
      await tx.ticket.update({
        where: { id: ticketId },
        data: { ...changes, updatedAt: new Date() },
      });
      await this.writeEvents(tx, ticketId, comment.authorId, events);
      if (watcherIds.length > 0) {
        const existing = new Set(
          (
            await tx.ticketWatcher.findMany({
              where: { ticketId, userId: { in: [...watcherIds] } },
              select: { userId: true },
            })
          ).map((w) => w.userId),
        );
        const missing = watcherIds.filter((u) => !existing.has(u));
        if (missing.length > 0) {
          await tx.ticketWatcher.createMany({
            data: missing.map((userId) => ({ ticketId, userId })),
          });
        }
      }
    });
    return id;
  }

  /** Add a watcher with its history row (automation); false when already watching. */
  async addWatcher(
    ticketId: string,
    userId: string,
    events: readonly EventData[],
  ): Promise<boolean> {
    return this.transaction(async (tx) => {
      if (await tx.ticketWatcher.findFirst({ where: { ticketId, userId } })) return false;
      await tx.ticketWatcher.create({ data: { ticketId, userId } });
      await this.writeEvents(tx, ticketId, null, events);
      return true;
    });
  }

  /** Tag the ticket (tag created by its normalised name); false when it had the tag. */
  async addTag(ticketId: string, name: string, events: readonly EventData[]): Promise<boolean> {
    const nameNormalized = name.trim().toLowerCase();
    return this.transaction(async (tx) => {
      const tag =
        (await tx.tag.findUnique({ where: { nameNormalized } })) ??
        (await tx.tag.create({ data: { id: this.newId(), name: name.trim(), nameNormalized } }));
      if (await tx.ticketTag.findFirst({ where: { ticketId, tagId: tag.id } })) return false;
      await tx.ticketTag.create({ data: { ticketId, tagId: tag.id } });
      await this.writeEvents(tx, ticketId, null, events);
      return true;
    });
  }

  // --- satisfaction survey (CSAT) ---

  async surveyAnswered(ticketId: string): Promise<boolean> {
    const row = await this.db.survey.findUnique({
      where: { ticketId },
      select: { respondedAt: true },
    });
    return Boolean(row?.respondedAt);
  }

  /** Store the requester's answer (the row may exist already from the resolved email, M10). */
  async answerSurvey(
    ticketId: string,
    requesterId: string,
    answer: { rating: number; comment: string | null },
    at: Date,
  ): Promise<void> {
    await this.db.survey.upsert({
      where: { ticketId },
      create: { id: this.newId(), ticketId, requesterId, ...answer, respondedAt: at },
      update: { ...answer, respondedAt: at },
    });
  }

  // --- links ---

  async linkExists(fromId: string, toId: string, kind: string): Promise<boolean> {
    const count = await this.db.ticketLink.count({
      where: {
        kind,
        OR: [
          { fromTicketId: fromId, toTicketId: toId },
          // RELATED has no direction: the reverse pair is the same link.
          ...(kind === 'RELATED' ? [{ fromTicketId: toId, toTicketId: fromId }] : []),
        ],
      },
    });
    return count > 0;
  }

  async createLink(from: TicketRow, to: TicketRow, kind: string, actorId: string): Promise<string> {
    const id = this.newId();
    await this.transaction(async (tx) => {
      await tx.ticketLink.create({
        data: { id, fromTicketId: from.id, toTicketId: to.id, kind, createdById: actorId },
      });
      await this.writeEvents(tx, from.id, actorId, [
        { kind: 'LINKED', field: kind, newValue: to.number },
      ]);
      await this.writeEvents(tx, to.id, actorId, [
        { kind: 'LINKED', field: kind, newValue: from.number },
      ]);
    });
    return id;
  }

  findLink(
    id: string,
  ): Promise<{ id: string; kind: string; fromTicketId: string; toTicketId: string } | null> {
    return this.db.ticketLink.findUnique({
      where: { id },
      select: { id: true, kind: true, fromTicketId: true, toTicketId: true },
    });
  }

  async deleteLink(
    link: { id: string; kind: string },
    from: TicketRow,
    to: TicketRow,
    actorId: string,
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.ticketLink.delete({ where: { id: link.id } });
      await this.writeEvents(tx, from.id, actorId, [
        { kind: 'UNLINKED', field: link.kind, oldValue: to.number },
      ]);
      await this.writeEvents(tx, to.id, actorId, [
        { kind: 'UNLINKED', field: link.kind, oldValue: from.number },
      ]);
    });
  }

  private async writeEvents(
    tx: DbTx,
    ticketId: string,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    if (events.length === 0) return;
    // createMany shares one createdAt per call on some providers; ids (UUIDv7) keep the order.
    await tx.ticketEvent.createMany({
      data: events.map((e) => ({
        id: this.newId(),
        ticketId,
        actorId,
        kind: e.kind,
        field: e.field ?? null,
        oldValue: e.oldValue ?? null,
        newValue: e.newValue ?? null,
      })),
    });
  }
}

interface SummaryRow {
  id: string;
  number: string;
  type: string;
  title: string;
  priority: string;
  teamId: string | null;
  categoryId: string | null;
  isMajorIncident: boolean;
  createdAt: Date;
  updatedAt: Date;
  status: { id: string; key: string; label: string; category: string };
  requester: { id: string; displayName: string };
  assignee: { id: string; displayName: string } | null;
  team: { name: string } | null;
}

function toSummary(row: SummaryRow): TicketSummary {
  return {
    id: row.id,
    number: row.number,
    type: row.type as TicketType,
    title: row.title,
    status: { ...row.status, category: row.status.category as StatusCategory },
    priority: row.priority as Priority,
    requester: row.requester,
    assignee: row.assignee,
    teamId: row.teamId,
    teamName: row.team?.name ?? null,
    categoryId: row.categoryId,
    isMajorIncident: row.isMajorIncident,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    sla: [], // filled by the service from the SLA module
  };
}
