import { newId } from '@itdesk/db';
import {
  MAIL_SECRET_FIELDS,
  mailDirectionOf,
  type MailChannel,
  type MailChannelKind,
  type MailTestResult,
  type mailChannelInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import type { SecretBox } from '../../core/crypto/secret-box.ts';
import { NotFoundError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { QueuedMail } from './outbox.ts';
import type { ChannelRow, MailRepository } from './repo.ts';
import type { MailTransport, TransportFactory } from './transport.ts';

type ChannelInput = z.infer<typeof mailChannelInputSchema>;
type Config = Record<string, unknown>;

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** Bound into each encrypted secret, so a secret copied to another row does not decrypt. */
const secretContext = (id: string) => `mail-channel:${id}`;

/**
 * Channel rows ↔ usable config: the secret field is encrypted at rest (docs/06-security.md) and
 * left out of every API answer.
 */
export class ChannelConfigs {
  private readonly repo: MailRepository;
  private readonly box: SecretBox;
  private readonly transports: TransportFactory;

  constructor(options: { repo: MailRepository; box: SecretBox; transports: TransportFactory }) {
    this.repo = options.repo;
    this.box = options.box;
    this.transports = options.transports;
  }

  /** Config with the secret decrypted, for a transport. */
  decode(row: ChannelRow): Config {
    const config = JSON.parse(row.config) as Config;
    const field = MAIL_SECRET_FIELDS[row.kind];
    const sealed = config[field];
    return {
      ...config,
      [field]:
        typeof sealed === 'string' && sealed ? this.box.decrypt(sealed, secretContext(row.id)) : '',
    };
  }

  /** JSON text to store; an empty secret keeps the one stored before. */
  encode(id: string, kind: MailChannelKind, config: Config, before: ChannelRow | null): string {
    const field = MAIL_SECRET_FIELDS[kind];
    const plain = config[field];
    const kept = before?.kind === kind ? (JSON.parse(before.config) as Config)[field] : undefined;
    const sealed =
      typeof plain === 'string' && plain !== '' ? this.box.encrypt(plain, secretContext(id)) : kept;
    return JSON.stringify({ ...config, [field]: sealed ?? '' });
  }

  view(row: ChannelRow): MailChannel {
    const { [MAIL_SECRET_FIELDS[row.kind]]: secret, ...config } = JSON.parse(row.config) as Config;
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      direction: row.direction,
      isEnabled: row.isEnabled,
      config,
      secretSet: typeof secret === 'string' && secret !== '',
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  transport(row: ChannelRow): MailTransport {
    return this.transports(row.kind, this.decode(row));
  }

  /** Transport and From address of an outgoing channel. */
  sender(row: ChannelRow): {
    transport: MailTransport;
    from: { address: string; name: string };
  } {
    const config = this.decode(row);
    const address = text(row.kind === 'GRAPH_MAIL' ? config.mailbox : config.fromAddress);
    return {
      transport: this.transports(row.kind, config),
      from: { address, name: text(config.fromName) },
    };
  }

  /** Addresses the desk receives on: replies go there, and mail from them is our own. */
  async ownAddresses(): Promise<string[]> {
    const rows = await this.repo.channels();
    return rows.flatMap((row) => {
      const config = JSON.parse(row.config) as Config;
      return [config.address, config.mailbox, config.fromAddress]
        .filter((a): a is string => typeof a === 'string' && a !== '')
        .map((a) => a.toLowerCase());
    });
  }

  /** Reply-To of outgoing mail: the first enabled incoming mailbox, if any. */
  async supportAddress(): Promise<string | null> {
    const [row] = await this.repo.enabled('IN');
    if (!row) return null;
    const config = JSON.parse(row.config) as Config;
    const address = row.kind === 'GRAPH_MAIL' ? config.mailbox : config.address;
    return typeof address === 'string' ? address : null;
  }
}

/** Admin → Email channels: CRUD and "Test connection" (`settings.channels.write`). */
export class MailChannelAdmin {
  private readonly repo: MailRepository;
  private readonly configs: ChannelConfigs;
  private readonly audit: AuditService;
  private readonly sendTest: (row: ChannelRow, mail: QueuedMail) => Promise<void>;
  private readonly now: () => Date;

  constructor(options: {
    repo: MailRepository;
    configs: ChannelConfigs;
    audit: AuditService;
    /** Sends one message through the given channel at once (no queue). */
    sendTest: (row: ChannelRow, mail: QueuedMail) => Promise<void>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.configs = options.configs;
    this.audit = options.audit;
    this.sendTest = options.sendTest;
    this.now = options.now ?? (() => new Date());
  }

  async list(): Promise<MailChannel[]> {
    return (await this.repo.channels()).map((row) => this.configs.view(row));
  }

  async create(input: ChannelInput, actor: AuditActor): Promise<{ id: string }> {
    const id = newId();
    await this.repo.createChannel(id, this.data(id, input, null));
    await this.record(actor, 'mail.channel.created', id, input);
    return { id };
  }

  async update(id: string, input: ChannelInput, actor: AuditActor): Promise<void> {
    const before = await this.require(id);
    await this.repo.updateChannel(id, this.data(id, input, before));
    await this.record(actor, 'mail.channel.updated', id, input);
  }

  async remove(id: string, actor: AuditActor): Promise<void> {
    await this.require(id);
    await this.repo.deleteChannel(id, this.now());
    await this.audit.record({
      action: 'mail.channel.deleted',
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'ChannelConfig',
      entityId: id,
    });
  }

  /** Log in (and open the folder); outgoing channels also send to `to` when given. */
  async test(id: string, to: string | undefined, orgName: string): Promise<MailTestResult> {
    const row = await this.require(id);
    try {
      await this.configs.transport(row).verify();
      if (to && row.direction !== 'IN') {
        await this.sendTest(row, {
          to,
          subject: `${orgName}: test message`,
          text: 'This is a test message from IT Desk. The email channel works.',
          html: '<p>This is a test message from IT Desk. The email channel works.</p>',
          event: 'mail.test',
        });
      }
      return { ok: true, error: null };
    } catch (error) {
      return {
        ok: false,
        error: (error instanceof Error ? error.message : String(error)).slice(0, 500),
      };
    }
  }

  private async require(id: string): Promise<ChannelRow> {
    const row = await this.repo.channel(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private data(id: string, input: ChannelInput, before: ChannelRow | null) {
    return {
      kind: input.kind,
      name: input.name,
      direction: mailDirectionOf(input),
      isEnabled: input.isEnabled,
      config: this.configs.encode(id, input.kind, input.config, before),
    };
  }

  /** The audit service masks the secret field (its key looks like one). */
  private record(actor: AuditActor, action: string, id: string, input: ChannelInput) {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'ChannelConfig',
      entityId: id,
      details: {
        kind: input.kind,
        name: input.name,
        isEnabled: input.isEnabled,
        config: input.config,
      },
    });
  }
}
