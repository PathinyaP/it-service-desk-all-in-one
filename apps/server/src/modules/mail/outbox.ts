import { randomBytes } from 'node:crypto';
import { createTransport } from 'nodemailer';
import type { SecretBox } from '../../core/crypto/secret-box.ts';
import { PermanentJobError, type JobRunner } from '../../core/jobs/runner.ts';
import type { ChannelConfigs } from './channels.ts';
import type { ChannelRow, MailRepository } from './repo.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    /** `sealed`: the message, encrypted (it may hold a reset or approval link). */
    'mail.send': { deliveryId: string; sealed: string };
  }
}

/** A rendered email for one recipient. */
export interface QueuedMail {
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Delivery log event (`ticket.created`, `auth.passwordReset` …). */
  event: string;
  ticket?: { id: string; number: string };
}

export const MAIL_SEND_ATTEMPTS = 5;

/**
 * Email out (docs/08-channels.md): the delivery log row and a `mail.send` job per message; the job
 * sends through the first enabled outgoing channel, with the runner's retries and back-off.
 * Ticket mail carries `[number]` in the subject and a Message-ID with the ticket id, so replies
 * find their ticket (docs/04-workflows.md §5).
 */
export class MailOutbox {
  private readonly repo: MailRepository;
  private readonly channels: ChannelConfigs;
  private readonly jobs: JobRunner;
  private readonly box: SecretBox;
  private readonly orgName: () => Promise<string>;
  private readonly now: () => Date;

  constructor(options: {
    repo: MailRepository;
    channels: ChannelConfigs;
    jobs: JobRunner;
    box: SecretBox;
    orgName: () => Promise<string>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.channels = options.channels;
    this.jobs = options.jobs;
    this.box = options.box;
    this.orgName = options.orgName;
    this.now = options.now ?? (() => new Date());
  }

  register(): void {
    this.jobs.register('mail.send', (payload, meta) => this.send(payload, meta.attempt));
  }

  /** `false` (nothing queued) when no outgoing channel is enabled. */
  async queue(mail: QueuedMail): Promise<boolean> {
    if ((await this.repo.enabled('OUT')).length === 0) return false;
    const deliveryId = await this.repo.queueDelivery({ recipient: mail.to, event: mail.event });
    await this.jobs.enqueue(
      'mail.send',
      { deliveryId, sealed: this.box.encrypt(JSON.stringify(mail), deliveryId) },
      { maxAttempts: MAIL_SEND_ATTEMPTS },
    );
    return true;
  }

  private async send(
    payload: { deliveryId: string; sealed: string },
    attempt: number,
  ): Promise<void> {
    const { deliveryId } = payload;
    const mail = JSON.parse(this.box.decrypt(payload.sealed, deliveryId)) as QueuedMail;
    const [channel] = await this.repo.enabled('OUT');
    if (!channel) {
      await this.repo.deliveryAttempt(deliveryId, {
        status: 'FAILED',
        error: 'No email channel configured',
      });
      throw new PermanentJobError('No email channel configured');
    }
    try {
      await this.repo.deliveryAttempt(deliveryId, {
        status: 'SENT',
        providerMessageId: await this.sendNow(channel, mail),
        sentAt: this.now(),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.repo.deliveryAttempt(deliveryId, {
        status: attempt >= MAIL_SEND_ATTEMPTS ? 'FAILED' : 'QUEUED',
        error: message.slice(0, 2000),
      });
      throw error;
    }
  }

  /** Compose and send through `channel` now; returns the Message-ID. */
  async sendNow(channel: ChannelRow, mail: QueuedMail): Promise<string> {
    const { transport, from } = this.channels.sender(channel);
    if (!transport.send) throw new Error('This channel does not send mail');
    const composed = await compose(mail, {
      from: { address: from.address, name: from.name || (await this.orgName()) },
      replyTo: await this.channels.supportAddress(),
      threadKey: mail.ticket ? await this.repo.threadKey(mail.ticket.id) : null,
    });
    await transport.send({ from: from.address, to: mail.to, raw: composed.raw });
    return composed.messageId;
  }
}

/** `[INC-2026-00042]` in front unless the subject names the ticket already. */
export function taggedSubject(subject: string, number: string | undefined): string {
  const line = subject.replace(/[\r\n]+/g, ' ').trim();
  return number && !line.includes(number) ? `[${number}] ${line}` : line;
}

/** Our Message-ID: the ticket id inside lets a reply find its ticket without a lookup. */
export function newMessageId(domain: string, ticketId: string | undefined): string {
  const random = randomBytes(9).toString('hex');
  return ticketId ? `<itdesk.${ticketId}.${random}@${domain}>` : `<itdesk-${random}@${domain}>`;
}

/** The MIME message (nodemailer's composer), ready for SMTP or Graph. */
export async function compose(
  mail: QueuedMail,
  options: {
    from: { address: string; name: string };
    replyTo: string | null;
    threadKey: string | null;
  },
): Promise<{ raw: Buffer; messageId: string }> {
  const domain = options.from.address.split('@')[1] ?? 'itdesk.invalid';
  const messageId = newMessageId(domain, mail.ticket?.id);
  const info = await createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: { address: options.from.address, name: options.from.name },
    to: mail.to,
    ...(options.replyTo ? { replyTo: options.replyTo } : {}),
    subject: taggedSubject(mail.subject, mail.ticket?.number),
    text: mail.text,
    html: mail.html,
    messageId,
    ...(options.threadKey ? { inReplyTo: options.threadKey, references: [options.threadKey] } : {}),
    headers: {
      // RFC 3834: machine-sent, so auto-responders stay quiet; people can still reply.
      'Auto-Submitted': 'auto-generated',
      'X-Auto-Response-Suppress': 'All',
    },
  });
  return { raw: info.message as Buffer, messageId };
}
