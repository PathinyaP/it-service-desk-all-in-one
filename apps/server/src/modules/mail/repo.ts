import { BaseRepository, notDeleted } from '@itdesk/db';
import type { InboundStatus, MailChannelKind, MailDirection } from '@itdesk/shared';

export interface ChannelRow {
  id: string;
  kind: MailChannelKind;
  name: string;
  direction: MailDirection;
  isEnabled: boolean;
  /** JSON text; the secret field is encrypted. */
  config: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChannelData {
  kind: MailChannelKind;
  name: string;
  direction: MailDirection;
  isEnabled: boolean;
  config: string;
}

export interface InboundRow {
  id: string;
  channelConfigId: string;
  externalId: string;
  fromAddress: string;
  subject: string | null;
  rawRef: string | null;
  status: InboundStatus;
  ticketId: string | null;
  error: string | null;
  receivedAt: Date;
}

export interface InboundListRow extends InboundRow {
  channelName: string;
  ticketNumber: string | null;
}

export interface SenderRow {
  id: string;
  isActive: boolean;
}

const MAIL_KINDS = ['SMTP', 'IMAP', 'GRAPH_MAIL'];
const LIST_LIMIT = 500;

/** Email channels, received mail and the email rows of the delivery log (docs/03: notify area). */
export class MailRepository extends BaseRepository {
  // --- channels ---

  async channels(): Promise<ChannelRow[]> {
    return (await this.db.channelConfig.findMany({
      where: { kind: { in: MAIL_KINDS }, ...notDeleted },
      orderBy: { createdAt: 'asc' },
    })) as ChannelRow[];
  }

  async channel(id: string): Promise<ChannelRow | null> {
    return (await this.db.channelConfig.findFirst({
      where: { id, kind: { in: MAIL_KINDS }, ...notDeleted },
    })) as ChannelRow | null;
  }

  /** Enabled channels that send (`OUT`) or receive (`IN`), oldest first. */
  async enabled(direction: 'OUT' | 'IN'): Promise<ChannelRow[]> {
    return (await this.db.channelConfig.findMany({
      where: {
        kind: { in: MAIL_KINDS },
        isEnabled: true,
        direction: { in: [direction, 'BOTH'] },
        ...notDeleted,
      },
      orderBy: { createdAt: 'asc' },
    })) as ChannelRow[];
  }

  /** The caller picks the id: it is bound into the encrypted secret. */
  async createChannel(id: string, data: ChannelData): Promise<void> {
    await this.db.channelConfig.create({ data: { id, ...data } });
  }

  async updateChannel(id: string, data: ChannelData): Promise<void> {
    await this.db.channelConfig.update({ where: { id }, data });
  }

  async deleteChannel(id: string, at: Date): Promise<void> {
    await this.db.channelConfig.update({
      where: { id },
      data: { deletedAt: at, isEnabled: false },
    });
  }

  // --- inbound ---

  async inboundExists(channelId: string, externalId: string): Promise<boolean> {
    const row = await this.db.inboundMessage.findFirst({
      where: { channelConfigId: channelId, externalId },
      select: { id: true },
    });
    return row !== null;
  }

  async createInbound(data: {
    channelConfigId: string;
    externalId: string;
    threadKey: string | null;
    fromAddress: string;
    subject: string | null;
    receivedAt: Date;
  }): Promise<string> {
    const id = this.newId();
    await this.db.inboundMessage.create({ data: { id, ...data } });
    return id;
  }

  async setRaw(id: string, rawRef: string): Promise<void> {
    await this.db.inboundMessage.update({ where: { id }, data: { rawRef } });
  }

  async finishInbound(
    id: string,
    status: InboundStatus,
    result: { ticketId?: string | null; error?: string | null },
  ): Promise<void> {
    await this.db.inboundMessage.update({
      where: { id },
      data: {
        status,
        ...(result.ticketId === undefined ? {} : { ticketId: result.ticketId }),
        error: result.error ?? null,
      },
    });
  }

  async inbound(id: string): Promise<InboundRow | null> {
    return (await this.db.inboundMessage.findFirst({ where: { id } })) as InboundRow | null;
  }

  async inboundList(status: InboundStatus | undefined): Promise<InboundListRow[]> {
    const rows = await this.db.inboundMessage.findMany({
      where: status ? { status } : {},
      include: { channelConfig: { select: { name: true } } },
      orderBy: { receivedAt: 'desc' },
      take: LIST_LIMIT,
    });
    const ticketIds = [...new Set(rows.flatMap((r) => (r.ticketId ? [r.ticketId] : [])))];
    const tickets = await this.db.ticket.findMany({
      where: { id: { in: ticketIds } },
      select: { id: true, number: true },
    });
    const numbers = new Map(tickets.map((t) => [t.id, t.number]));
    return rows.map(({ channelConfig, ...row }) => ({
      ...(row as InboundRow),
      channelName: channelConfig.name,
      ticketNumber: row.ticketId ? (numbers.get(row.ticketId) ?? null) : null,
    }));
  }

  // --- lookups for threading and senders (read only; changes go through the ticket service) ---

  async userByEmail(email: string): Promise<SenderRow | null> {
    return this.db.user.findFirst({
      where: { emailNormalized: email.toLowerCase(), ...notDeleted },
      select: { id: true, isActive: true },
    });
  }

  /** Tickets an email thread points at: our Message-IDs on comments or as thread root. */
  async ticketIdsForMessageIds(messageIds: readonly string[]): Promise<string[]> {
    if (messageIds.length === 0) return [];
    const [comments, roots] = await Promise.all([
      this.db.ticketComment.findMany({
        where: { externalId: { in: [...messageIds] } },
        select: { ticketId: true },
      }),
      this.db.ticket.findMany({
        where: { emailThreadKey: { in: [...messageIds] }, ...notDeleted },
        select: { id: true },
      }),
    ]);
    return [...comments.map((c) => c.ticketId), ...roots.map((t) => t.id)];
  }

  /** Message-ID of the email that opened the ticket, if one did. */
  async threadKey(ticketId: string): Promise<string | null> {
    const row = await this.db.ticket.findFirst({
      where: { id: ticketId },
      select: { emailThreadKey: true },
    });
    return row?.emailThreadKey ?? null;
  }

  async ticketIdByNumber(number: string): Promise<string | null> {
    const row = await this.db.ticket.findFirst({
      where: { number, ...notDeleted },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  async roleId(key: string): Promise<string | null> {
    const row = await this.db.role.findFirst({
      where: { key, ...notDeleted },
      select: { id: true },
    });
    return row?.id ?? null;
  }

  // --- delivery log (email rows) ---

  async queueDelivery(data: { recipient: string; event: string }): Promise<string> {
    const id = this.newId();
    await this.db.deliveryLog.create({
      data: { id, channel: 'EMAIL', status: 'QUEUED', ...data },
    });
    return id;
  }

  async deliveryAttempt(
    id: string,
    result:
      | { status: 'SENT'; providerMessageId: string; sentAt: Date }
      | { status: 'QUEUED' | 'FAILED'; error: string },
  ): Promise<void> {
    await this.db.deliveryLog.update({
      where: { id },
      data: { ...result, attempts: { increment: 1 } },
    });
  }
}
