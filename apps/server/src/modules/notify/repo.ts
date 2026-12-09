import { BaseRepository, notDeleted } from '@itdesk/db';
import type { NotifyChannel, NotifyEvent, NotifyRecipient, SlaMetric } from '@itdesk/shared';

export interface RuleRow {
  id: string;
  name: string;
  event: string;
  recipientType: string;
  recipientRef: string | null;
  channel: string;
  isActive: boolean;
  sortOrder: number;
}

export interface RuleData {
  name: string;
  event: NotifyEvent;
  recipientType: NotifyRecipient;
  recipientRef: string | null;
  channel: NotifyChannel;
  isActive: boolean;
  sortOrder: number;
}

export interface TemplateRow {
  event: string;
  channel: string;
  locale: string;
  subject: string | null;
  bodyHtml: string;
  updatedAt: Date;
}

export interface Recipient {
  id: string;
  displayName: string;
  email: string | null;
  locale: string;
  timeZone: string;
}

export interface TicketFacts {
  id: string;
  number: string;
  title: string;
  requesterId: string;
  assigneeId: string | null;
  teamId: string | null;
  statusLabel: string;
  priority: string;
}

export interface DeliveryRow {
  id: string;
  channel: string;
  recipient: string;
  event: string | null;
  status: string;
  attempts: number;
  error: string | null;
  sentAt: Date | null;
  createdAt: Date;
}

export interface InAppRow {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

const RECIPIENT = {
  id: true,
  displayName: true,
  email: true,
  locale: true,
  timeZone: true,
} as const;
const LIST_LIMIT = 200;

/** Rules, templates, in-app notifications, delivery log, and the ticket facts messages need. */
export class NotifyRepository extends BaseRepository {
  // --- rules ---

  rules(): Promise<RuleRow[]> {
    return this.db.notificationRule.findMany({
      where: notDeleted,
      orderBy: [{ event: 'asc' }, { sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  activeRules(event: NotifyEvent): Promise<RuleRow[]> {
    return this.db.notificationRule.findMany({
      where: { event, isActive: true, ...notDeleted },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    });
  }

  findRule(id: string): Promise<RuleRow | null> {
    return this.db.notificationRule.findFirst({ where: { id, ...notDeleted } });
  }

  async createRule(data: RuleData): Promise<string> {
    const id = this.newId();
    await this.db.notificationRule.create({ data: { id, ...data } });
    return id;
  }

  async updateRule(id: string, data: RuleData): Promise<void> {
    await this.db.notificationRule.update({ where: { id }, data });
  }

  async deleteRule(id: string, at: Date): Promise<void> {
    await this.db.notificationRule.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- templates ---

  templates(): Promise<TemplateRow[]> {
    return this.db.notificationTemplate.findMany({ where: { isActive: true } });
  }

  findTemplate(event: string, channel: string, locale: string): Promise<TemplateRow | null> {
    return this.db.notificationTemplate.findFirst({
      where: { event, channel, locale, isActive: true },
    });
  }

  async saveTemplate(
    key: { event: string; channel: string; locale: string },
    data: { subject: string; bodyHtml: string },
    userId: string,
  ): Promise<void> {
    await this.db.notificationTemplate.upsert({
      where: { event_channel_locale: key },
      create: { id: this.newId(), ...key, ...data, updatedBy: userId },
      update: { ...data, isActive: true, updatedBy: userId },
    });
  }

  async deleteTemplate(key: { event: string; channel: string; locale: string }): Promise<boolean> {
    const { count } = await this.db.notificationTemplate.deleteMany({ where: key });
    return count > 0;
  }

  // --- people and tickets ---

  /** Active, not deleted users among `ids`. */
  users(ids: readonly string[]): Promise<Recipient[]> {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.user.findMany({
      where: { id: { in: [...ids] }, isActive: true, ...notDeleted },
      select: RECIPIENT,
    });
  }

  async userName(id: string | null): Promise<string | null> {
    if (!id) return null;
    const user = await this.db.user.findFirst({ where: { id }, select: { displayName: true } });
    return user?.displayName ?? null;
  }

  async ticket(id: string): Promise<TicketFacts | null> {
    const row = await this.db.ticket.findFirst({
      where: { id, ...notDeleted },
      select: {
        id: true,
        number: true,
        title: true,
        requesterId: true,
        assigneeId: true,
        teamId: true,
        priority: true,
        status: { select: { label: true } },
      },
    });
    if (!row) return null;
    const { status, ...rest } = row;
    return { ...rest, statusLabel: status.label };
  }

  /** The running SLA clock due first (for Teams cards), if any. */
  async nextSlaDue(ticketId: string): Promise<{ metric: SlaMetric; dueAt: Date } | null> {
    const clock = await this.db.slaClock.findFirst({
      where: { ticketId, stoppedAt: null, pausedAt: null },
      orderBy: { dueAt: 'asc' },
      select: { metric: true, dueAt: true },
    });
    return clock ? { metric: clock.metric as SlaMetric, dueAt: clock.dueAt } : null;
  }

  async teamName(id: string | null): Promise<string | null> {
    if (!id) return null;
    const team = await this.db.team.findFirst({ where: { id }, select: { name: true } });
    return team?.name ?? null;
  }

  async teamMemberIds(teamId: string, leadsOnly: boolean): Promise<string[]> {
    const rows = await this.db.teamMember.findMany({
      where: { teamId, ...(leadsOnly ? { isLead: true } : {}) },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async watcherIds(ticketId: string): Promise<string[]> {
    const rows = await this.db.ticketWatcher.findMany({
      where: { ticketId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  async commentBody(id: string): Promise<string | null> {
    const row = await this.db.ticketComment.findFirst({
      where: { id },
      select: { bodyHtml: true },
    });
    return row?.bodyHtml ?? null;
  }

  approval(id: string): Promise<{ id: string; ticketId: string; approverId: string } | null> {
    return this.db.approval.findFirst({
      where: { id },
      select: { id: true, ticketId: true, approverId: true },
    });
  }

  /** Stored profile switches (`UserPreference`) with these keys, as `userId → key → value`. */
  async preferences(
    userIds: readonly string[],
    keys: readonly string[],
  ): Promise<Map<string, Map<string, string>>> {
    const rows = await this.db.userPreference.findMany({
      where: { userId: { in: [...userIds] }, key: { in: [...keys] } },
      select: { userId: true, key: true, value: true },
    });
    const byUser = new Map<string, Map<string, string>>();
    for (const row of rows) {
      const own = byUser.get(row.userId) ?? new Map<string, string>();
      own.set(row.key, row.value);
      byUser.set(row.userId, own);
    }
    return byUser;
  }

  // --- in-app ---

  async createInApp(data: {
    userId: string;
    kind: string;
    title: string;
    body: string | null;
    link: string | null;
    entity: string | null;
    entityId: string | null;
  }): Promise<string> {
    const id = this.newId();
    await this.db.notification.create({ data: { id, ...data } });
    return id;
  }

  inApp(userId: string, unreadOnly: boolean): Promise<InAppRow[]> {
    return this.db.notification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 50,
    });
  }

  unreadCount(userId: string): Promise<number> {
    return this.db.notification.count({ where: { userId, readAt: null } });
  }

  async markRead(userId: string, id: string | null, at: Date): Promise<number> {
    const { count } = await this.db.notification.updateMany({
      where: { userId, readAt: null, ...(id ? { id } : {}) },
      data: { readAt: at },
    });
    return count;
  }

  async inAppExists(userId: string, id: string): Promise<boolean> {
    return (await this.db.notification.count({ where: { id, userId } })) > 0;
  }

  // --- delivery log ---

  async logDelivery(data: {
    channel: string;
    recipient: string;
    event: string;
    templateId?: string | null;
    notificationId?: string | null;
    status: string;
    error?: string | null;
    sentAt?: Date | null;
  }): Promise<string> {
    const id = this.newId();
    await this.db.deliveryLog.create({ data: { id, ...data } });
    return id;
  }

  deliveries(filter: {
    status?: string;
    channel?: string;
    event?: string;
  }): Promise<DeliveryRow[]> {
    return this.db.deliveryLog.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.channel ? { channel: filter.channel } : {}),
        ...(filter.event ? { event: filter.event } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: LIST_LIMIT,
    });
  }
}
