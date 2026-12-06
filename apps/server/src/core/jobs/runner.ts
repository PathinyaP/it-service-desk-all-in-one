import { hostname } from 'node:os';
import { newId } from '@itdesk/db';
import type { JobRepository } from './repo.ts';

/**
 * Job types and their payloads. Modules add theirs by augmentation:
 *   declare module '../../core/jobs/runner.ts' { interface JobTypes { 'mail.send': { id: string } } }
 */
export interface JobTypes {
  'jobs.cleanup': Record<string, never>;
}

export type JobType = Extract<keyof JobTypes, string>;
export type JobHandler<T extends JobType> = (
  payload: JobTypes[T],
  meta: { id: string; attempt: number },
) => Promise<void>;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface JobRunnerOptions {
  repo: JobRepository;
  logger: Logger;
  /** How often to look for due jobs (docs/02-architecture.md §6: 2 s). */
  pollMs?: number;
  /** A claimed job not finished within the lease is retried by the next poll. */
  leaseMs?: number;
  now?: () => Date;
}

const MAX_ERROR_CHARS = 2000;

/** Exponential back-off: 30 s, 1 min, 2 min … capped at 1 h. */
export function retryDelayMs(attempt: number): number {
  return Math.min(30_000 * 2 ** Math.max(0, attempt - 1), 3_600_000);
}

/** The `JobQueue` of ADR-003: enqueue from anywhere, run in this process. */
export class JobRunner {
  readonly workerId = `${hostname()}:${String(process.pid)}:${newId().slice(-8)}`;
  private readonly repo: JobRepository;
  private readonly log: Logger;
  private readonly pollMs: number;
  private readonly leaseMs: number;
  private readonly now: () => Date;
  private readonly handlers = new Map<string, JobHandler<JobType>>();
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<number> | undefined;

  constructor(options: JobRunnerOptions) {
    this.repo = options.repo;
    this.log = options.logger;
    this.pollMs = options.pollMs ?? 2000;
    this.leaseMs = options.leaseMs ?? 5 * 60_000;
    this.now = options.now ?? (() => new Date());
  }

  register<T extends JobType>(type: T, handler: JobHandler<T>): void {
    if (this.handlers.has(type)) throw new Error(`Job handler already registered: ${type}`);
    this.handlers.set(type, handler as JobHandler<JobType>);
  }

  async enqueue<T extends JobType>(
    type: T,
    payload: JobTypes[T],
    options: { runAt?: Date; maxAttempts?: number } = {},
  ): Promise<string> {
    return this.repo.enqueue({
      type,
      payload: JSON.stringify(payload),
      runAt: options.runAt ?? this.now(),
      maxAttempts: options.maxAttempts ?? 5,
    });
  }

  hasPending(type: JobType): Promise<boolean> {
    return this.repo.hasPending(type);
  }

  /** Run due jobs one after another until none is left; returns how many ran. */
  runOnce(): Promise<number> {
    // Never two loops at once (timer tick while a test calls runOnce).
    this.running ??= this.drain().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.runOnce().catch((error: unknown) => {
        this.log.error({ err: error }, 'job runner poll failed');
      });
    }, this.pollMs);
    this.timer.unref();
  }

  /** Stop polling and wait for the job in hand. */
  async stop(): Promise<void> {
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running;
  }

  private async drain(): Promise<number> {
    let count = 0;
    for (;;) {
      const job = await this.repo.claimNext(this.workerId, this.now(), this.leaseMs);
      if (!job) return count;
      count += 1;
      await this.execute(job);
    }
  }

  private async execute(job: {
    id: string;
    type: string;
    payload: string;
    attempts: number;
    maxAttempts: number;
  }): Promise<void> {
    const handler = this.handlers.get(job.type);
    try {
      if (!handler) throw new PermanentJobError(`No handler for job type ${job.type}`);
      await handler(JSON.parse(job.payload) as never, { id: job.id, attempt: job.attempts });
      await this.repo.complete(job.id, this.workerId);
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(
        0,
        MAX_ERROR_CHARS,
      );
      const final = error instanceof PermanentJobError || job.attempts >= job.maxAttempts;
      const retryAt = final ? null : new Date(this.now().getTime() + retryDelayMs(job.attempts));
      await this.repo.fail(job.id, this.workerId, message, retryAt);
      const fields = { jobId: job.id, type: job.type, attempt: job.attempts, error: message };
      if (final) this.log.error(fields, 'job failed permanently');
      else this.log.warn(fields, 'job failed; will retry');
    }
  }
}

/** Throw from a handler when retrying cannot help (bad payload, missing record). */
export class PermanentJobError extends Error {
  override readonly name = 'PermanentJobError';
}
