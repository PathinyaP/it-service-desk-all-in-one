import { newId } from '@itdesk/db';
import type { TeamsTestResult, TeamsWebhook, teamsWebhookInputSchema } from '@itdesk/shared';
import type { z } from 'zod';
import type { SecretBox } from '../../core/crypto/secret-box.ts';
import { AppError, NotFoundError } from '../../core/errors.ts';
import { PermanentJobError, type JobRunner } from '../../core/jobs/runner.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { adaptiveCardMessage, type TeamsCard } from './card.ts';
import type { TeamsRepository, WebhookRow } from './repo.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'teams.post': { deliveryId: string; webhookId: string; card: TeamsCard };
  }
}

type Input = z.infer<typeof teamsWebhookInputSchema>;

/** POSTs a JSON body to a webhook URL; throws when Teams does not accept it. */
export type TeamsPoster = (url: string, body: object) => Promise<void>;

export const TEAMS_POST_ATTEMPTS = 5;
const TIMEOUT_MS = 15_000;

/** Bound into each encrypted URL, so a URL copied to another row does not decrypt. */
const secretContext = (id: string) => `teams-webhook:${id}`;

/** The real POST: no redirects (the URL is the only place we send to), short timeout. */
export const postToTeams: TeamsPoster = async (url, body) => {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const detail = (await res.text().catch(() => '')).slice(0, 300);
    throw new Error(`Teams answered ${String(res.status)}${detail ? `: ${detail}` : ''}`);
  }
};

/**
 * Microsoft Teams, notify only (docs/08-channels.md): Admin → Teams webhooks (the Workflows URL is
 * encrypted at rest and never returned), and a `teams.post` job per card with the runner's retries.
 */
export class TeamsWebhooks {
  private readonly repo: TeamsRepository;
  private readonly box: SecretBox;
  private readonly jobs: JobRunner;
  private readonly audit: AuditService;
  private readonly post: TeamsPoster;
  private readonly now: () => Date;

  constructor(options: {
    repo: TeamsRepository;
    box: SecretBox;
    jobs: JobRunner;
    audit: AuditService;
    post?: TeamsPoster;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.box = options.box;
    this.jobs = options.jobs;
    this.audit = options.audit;
    this.post = options.post ?? postToTeams;
    this.now = options.now ?? (() => new Date());
  }

  register(): void {
    this.jobs.register('teams.post', (payload, meta) => this.send(payload, meta.attempt));
  }

  // --- admin ---

  async list(): Promise<TeamsWebhook[]> {
    return (await this.repo.webhooks()).map((row) => ({
      id: row.id,
      name: row.name,
      isEnabled: row.isEnabled,
      host: stored(row).host,
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  /** Name of a webhook, for the rule list; `null` when it is gone. */
  async name(id: string): Promise<string | null> {
    return (await this.repo.webhook(id))?.name ?? null;
  }

  async create(input: Input, actor: AuditActor): Promise<{ id: string }> {
    if (!input.url) throw new AppError(400, 'validation_error', 'The webhook URL is needed');
    const id = newId();
    await this.repo.createWebhook(id, this.data(id, input, null));
    await this.record(actor, 'teams.webhook.created', id, input);
    return { id };
  }

  async update(id: string, input: Input, actor: AuditActor): Promise<void> {
    const before = await this.require(id);
    await this.repo.updateWebhook(id, this.data(id, input, before));
    await this.record(actor, 'teams.webhook.updated', id, input);
  }

  async remove(id: string, actor: AuditActor): Promise<void> {
    await this.require(id);
    await this.repo.deleteWebhook(id, this.now());
    await this.audit.record({
      action: 'teams.webhook.deleted',
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'ChannelConfig',
      entityId: id,
    });
  }

  /** Posts a test card at once; the answer says what Teams replied. */
  async test(id: string, card: TeamsCard): Promise<TeamsTestResult> {
    const row = await this.require(id);
    try {
      await this.post(this.url(row), adaptiveCardMessage(card));
      return { ok: true, error: null };
    } catch (error) {
      return { ok: false, error: errorText(error).slice(0, 500) };
    }
  }

  // --- posting ---

  /** `false` (nothing queued) when the webhook is gone or turned off. */
  async queue(webhookId: string, card: TeamsCard, event: string): Promise<boolean> {
    const row = await this.repo.webhook(webhookId);
    if (!row?.isEnabled) return false;
    const deliveryId = await this.repo.queueDelivery({ recipient: `teams:${row.name}`, event });
    await this.jobs.enqueue(
      'teams.post',
      { deliveryId, webhookId, card },
      { maxAttempts: TEAMS_POST_ATTEMPTS },
    );
    return true;
  }

  private async send(
    payload: { deliveryId: string; webhookId: string; card: TeamsCard },
    attempt: number,
  ): Promise<void> {
    const { deliveryId } = payload;
    const row = await this.repo.webhook(payload.webhookId);
    if (!row?.isEnabled) {
      const error = 'The Teams webhook was deleted or turned off';
      await this.repo.deliveryAttempt(deliveryId, { status: 'FAILED', error });
      throw new PermanentJobError(error);
    }
    try {
      await this.post(this.url(row), adaptiveCardMessage(payload.card));
      await this.repo.deliveryAttempt(deliveryId, { status: 'SENT', sentAt: this.now() });
    } catch (error) {
      await this.repo.deliveryAttempt(deliveryId, {
        status: attempt >= TEAMS_POST_ATTEMPTS ? 'FAILED' : 'QUEUED',
        error: errorText(error).slice(0, 2000),
      });
      throw error;
    }
  }

  private url(row: WebhookRow): string {
    return this.box.decrypt(stored(row).url, secretContext(row.id));
  }

  private async require(id: string): Promise<WebhookRow> {
    const row = await this.repo.webhook(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  /** An empty URL keeps the stored one. */
  private data(id: string, input: Input, before: WebhookRow | null) {
    const config = input.url
      ? { url: this.box.encrypt(input.url, secretContext(id)), host: new URL(input.url).host }
      : stored(before);
    return { name: input.name, isEnabled: input.isEnabled, config: JSON.stringify(config) };
  }

  /** The URL is never written to the audit log: only where it points. */
  private record(actor: AuditActor, action: string, id: string, input: Input) {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'ChannelConfig',
      entityId: id,
      details: {
        name: input.name,
        isEnabled: input.isEnabled,
        ...(input.url ? { host: new URL(input.url).host } : {}),
      },
    });
  }
}

function stored(row: WebhookRow | null): { url: string; host: string | null } {
  const config = row ? (JSON.parse(row.config) as { url?: unknown; host?: unknown }) : {};
  return {
    url: typeof config.url === 'string' ? config.url : '',
    host: typeof config.host === 'string' ? config.host : null,
  };
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
