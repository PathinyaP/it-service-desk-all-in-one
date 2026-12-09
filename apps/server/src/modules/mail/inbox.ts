import { Readable } from 'node:stream';
import {
  commentCreateSchema,
  ticketCreateSchema,
  type InboundMessage,
  type InboundStatus,
} from '@itdesk/shared';
import { AppError, NotFoundError } from '../../core/errors.ts';
import { richTextToPlain } from '../../core/html.ts';
import type { I18nService } from '../../core/i18n/service.ts';
import type { JobRunner } from '../../core/jobs/runner.ts';
import type { Scheduler } from '../../core/jobs/scheduler.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { FileService } from '../files/service.ts';
import { Principal } from '../rbac/principal.ts';
import type { CommentService } from '../tickets/comments.ts';
import type { TicketService } from '../tickets/service.ts';
import type { ChannelConfigs } from './channels.ts';
import type { MailOutbox } from './outbox.ts';
import {
  parseEmail,
  stripQuoted,
  textToHtml,
  ticketIdsInThread,
  ticketNumberInSubject,
  type ParsedEmail,
} from './parse.ts';
import type { ChannelRow, MailRepository } from './repo.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'mail.poll': Record<string, never>;
  }
}

/** Entity of a stored raw message (`InboundMessage.rawRef` is its attachment id). */
export const INBOUND_FILES = 'InboundMessage';
/** docs/08-channels.md: poll every 60 s. */
const POLL_MS = 60_000;
const PER_POLL = 50;

type Outcome = { status: InboundStatus; ticketId?: string | null; error?: string | null };

/**
 * Email in (docs/04-workflows.md §5): poll each enabled incoming mailbox → keep the raw message →
 * drop loops and bulk mail → reply to a known ticket (Message-ID, then `[number]` in the subject)
 * or open a new one → unknown senders by the `mail.unknownSender` rule.
 */
export class MailInbox {
  private readonly repo: MailRepository;
  private readonly configs: ChannelConfigs;
  private readonly outbox: MailOutbox;
  private readonly tickets: TicketService;
  private readonly comments: CommentService;
  private readonly files: FileService;
  private readonly settings: SettingsService;
  private readonly audit: AuditService;
  private readonly i18n: I18nService;
  private readonly principalOf: (userId: string) => Promise<Principal>;
  private readonly createRequester: (email: string, name: string) => Promise<string>;
  private readonly log: { warn(obj: object, msg: string): void };
  private readonly now: () => Date;

  constructor(options: {
    repo: MailRepository;
    configs: ChannelConfigs;
    outbox: MailOutbox;
    tickets: TicketService;
    comments: CommentService;
    files: FileService;
    settings: SettingsService;
    audit: AuditService;
    i18n: I18nService;
    principalOf: (userId: string) => Promise<Principal>;
    /** New active user with the requester role; returns the id. */
    createRequester: (email: string, name: string) => Promise<string>;
    log: { warn(obj: object, msg: string): void };
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.configs = options.configs;
    this.outbox = options.outbox;
    this.tickets = options.tickets;
    this.comments = options.comments;
    this.files = options.files;
    this.settings = options.settings;
    this.audit = options.audit;
    this.i18n = options.i18n;
    this.principalOf = options.principalOf;
    this.createRequester = options.createRequester;
    this.log = options.log;
    this.now = options.now ?? (() => new Date());
  }

  register(jobs: JobRunner, scheduler: Scheduler): void {
    jobs.register('mail.poll', () => this.poll());
    scheduler.every('mail.poll', POLL_MS, {});
  }

  /** One pass over every enabled incoming mailbox; one failing mailbox does not stop the rest. */
  async poll(): Promise<void> {
    const maxBytes = (await this.settings.get('mail.maxSizeMb')) * 1024 * 1024;
    for (const channel of await this.repo.enabled('IN')) {
      const transport = this.configs.transport(channel);
      try {
        await transport.receive?.((raw) => this.receive(channel, raw), PER_POLL, maxBytes);
      } catch (error) {
        this.log.warn({ err: error, channelId: channel.id }, 'mailbox poll failed');
      }
    }
  }

  /** Record one received message and turn it into a ticket or comment. */
  async receive(channel: ChannelRow, raw: Buffer): Promise<void> {
    const parsed = await parseEmail(raw);
    const externalId = parsed.messageId.slice(0, 450);
    // The same message seen again (moved back, a second poll after a crash): already handled.
    if (await this.repo.inboundExists(channel.id, externalId)) return;
    const id = await this.repo.createInbound({
      channelConfigId: channel.id,
      externalId,
      threadKey: parsed.threadIds[0]?.slice(0, 450) ?? null,
      fromAddress: (parsed.from?.address ?? '').slice(0, 320),
      subject: parsed.subject || null,
      receivedAt: this.now(),
    });
    if (raw.includes('X-ITDesk-Too-Large:')) {
      await this.repo.finishInbound(id, 'FAILED', { error: 'Larger than the email size limit' });
      return;
    }
    const rawRef = await this.files.storeSystem(
      Readable.from(raw),
      { fileName: 'message.eml', contentType: 'message/rfc822' },
      { entity: INBOUND_FILES, entityId: id },
    );
    await this.repo.setRaw(id, rawRef);
    await this.finish(id, await this.safely(() => this.handle(channel, parsed, null)));
  }

  // --- the inbound queue (agent review of held mail) ---

  async list(status: InboundStatus | undefined): Promise<InboundMessage[]> {
    return (await this.repo.inboundList(status)).map((row) => ({
      id: row.id,
      channelId: row.channelConfigId,
      channelName: row.channelName,
      fromAddress: row.fromAddress,
      subject: row.subject,
      status: row.status,
      ticketId: row.ticketId,
      ticketNumber: row.ticketNumber,
      error: row.error,
      receivedAt: row.receivedAt.toISOString(),
    }));
  }

  /** Accept a held or failed message: run it again, creating the sender as a requester if needed. */
  async accept(id: string, actor: AuditActor): Promise<void> {
    const row = await this.repo.inbound(id);
    if (!row || !['HELD', 'FAILED'].includes(row.status) || !row.rawRef) throw new NotFoundError();
    const channel = await this.repo.channel(row.channelConfigId);
    const raw = await this.files.readSystem(row.rawRef);
    if (!channel || !raw) throw new NotFoundError();
    const parsed = await parseEmail(raw);
    await this.finish(id, await this.safely(() => this.handle(channel, parsed, 'CREATE_USER')));
    await this.record(actor, 'mail.inbound.accepted', id);
  }

  async discard(id: string, actor: AuditActor): Promise<void> {
    const row = await this.repo.inbound(id);
    if (!row || !['HELD', 'FAILED'].includes(row.status)) throw new NotFoundError();
    await this.repo.finishInbound(id, 'IGNORED', { error: 'Discarded by an agent' });
    await this.record(actor, 'mail.inbound.discarded', id);
  }

  // --- processing ---

  private async handle(
    channel: ChannelRow,
    mail: ParsedEmail,
    rule: 'CREATE_USER' | null,
  ): Promise<Outcome> {
    if (!mail.from) return { status: 'IGNORED', error: 'No sender address' };
    if (mail.automated) return { status: 'IGNORED', error: mail.automated };
    if ((await this.configs.ownAddresses()).includes(mail.from.address)) {
      return { status: 'IGNORED', error: 'Sent by the desk itself' };
    }

    let sender = await this.repo.userByEmail(mail.from.address);
    if (sender && !sender.isActive)
      return { status: 'HELD', error: 'The sender’s account is inactive' };
    if (!sender) {
      const unknown = rule ?? (await this.settings.get('mail.unknownSender'));
      if (unknown === 'HOLD') return { status: 'HELD', error: 'Unknown sender' };
      if (unknown === 'REJECT') {
        await this.bounce(mail);
        return { status: 'IGNORED', error: 'Unknown sender (rejected)' };
      }
      const userId = await this.createRequester(mail.from.address, mail.from.name);
      sender = { id: userId, isActive: true };
    }

    const principal = await this.principalOf(sender.id);
    const attachmentIds = await this.upload(mail, sender.id);
    const existing = await this.findTicket(mail);
    if (existing) {
      const commented = await this.comment(existing, mail, principal, attachmentIds);
      if (commented) return { status: 'PROCESSED', ticketId: existing };
    }
    return {
      status: 'PROCESSED',
      ticketId: await this.open(channel, mail, sender.id, attachmentIds),
    };
  }

  /** Thread headers first (our Message-IDs, stored ones), then the number in the subject. */
  private async findTicket(mail: ParsedEmail): Promise<string | null> {
    const [byId] = ticketIdsInThread(mail.threadIds).reverse();
    if (byId) return byId;
    const [byStored] = await this.repo.ticketIdsForMessageIds(mail.threadIds);
    if (byStored) return byStored;
    const number = ticketNumberInSubject(mail.subject);
    return number ? this.repo.ticketIdByNumber(number) : null;
  }

  /**
   * A public reply as the sender. `false` when they may not reply there (not their ticket, closed,
   * merged): the mail then opens a new ticket instead, so nobody writes into a stranger's ticket.
   */
  private async comment(
    ticketId: string,
    mail: ParsedEmail,
    principal: Principal,
    attachmentIds: string[],
  ): Promise<boolean> {
    const reply = stripQuoted(mail.text || richTextToPlain(mail.html, 200_000));
    const input = commentCreateSchema.parse({
      bodyHtml: textToHtml(reply) || '<p></p>',
      visibility: 'PUBLIC',
      attachmentIds,
    });
    try {
      await this.comments.create(ticketId, input, principal, { messageId: mail.messageId });
      return true;
    } catch (error) {
      if (error instanceof AppError && error.status < 500) return false;
      throw error;
    }
  }

  private async open(
    channel: ChannelRow,
    mail: ParsedEmail,
    requesterId: string,
    attachmentIds: string[],
  ): Promise<string> {
    const routing = this.configs.decode(channel) as {
      teamId?: string | null;
      categoryId?: string | null;
    };
    const input = ticketCreateSchema.parse({
      title: (mail.subject || '(no subject)').slice(0, 250),
      descriptionHtml: (mail.html || textToHtml(mail.text)).slice(0, 200_000),
      requesterId,
      teamId: routing.teamId ?? null,
      categoryId: routing.categoryId ?? null,
      source: 'EMAIL',
      attachmentIds,
    });
    // The requester raises it; routing to the mailbox's team is the desk's rule, not theirs.
    const raiser = new Principal(requesterId, ['ticket.create', 'ticket.update.all'], []);
    const { id } = await this.tickets.create(input, raiser, undefined, {
      threadKey: mail.messageId.slice(0, 450),
    });
    return id;
  }

  /** Attachments as the sender's uploads; a type the desk does not allow is left out. */
  private async upload(mail: ParsedEmail, userId: string): Promise<string[]> {
    const ids: string[] = [];
    for (const file of mail.attachments.slice(0, 20)) {
      try {
        ids.push((await this.files.upload(Readable.from(file.content), file.fileName, userId)).id);
      } catch (error) {
        if (!(error instanceof AppError) || error.status >= 500) throw error;
      }
    }
    return ids;
  }

  /** "We could not accept your message" to an unknown sender (only when a channel can send). */
  private async bounce(mail: ParsedEmail): Promise<void> {
    if (!mail.from) return;
    const locale = await this.settings.get('general.defaultLocale');
    const orgName = await this.settings.get('general.orgName');
    const t = (key: 'email:mail.rejected.subject' | 'email:mail.rejected.body') =>
      this.i18n.t(locale, key, { orgName, subject: mail.subject });
    const body = t('email:mail.rejected.body');
    await this.outbox.queue({
      to: mail.from.address,
      subject: t('email:mail.rejected.subject'),
      text: body,
      html: textToHtml(body),
      event: 'mail.rejected',
    });
  }

  private async safely(work: () => Promise<Outcome>): Promise<Outcome> {
    try {
      return await work();
    } catch (error) {
      return {
        status: 'FAILED',
        error: (error instanceof Error ? error.message : String(error)).slice(0, 2000),
      };
    }
  }

  private finish(id: string, outcome: Outcome): Promise<void> {
    return this.repo.finishInbound(id, outcome.status, outcome);
  }

  private record(actor: AuditActor, action: string, id: string): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: INBOUND_FILES,
      entityId: id,
    });
  }
}
