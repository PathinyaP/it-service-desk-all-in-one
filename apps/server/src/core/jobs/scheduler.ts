import type { JobRunner, JobType, JobTypes } from './runner.ts';

export interface Schedule<T extends JobType = JobType> {
  type: T;
  everyMs: number;
  payload: JobTypes[T];
}

interface Logger {
  error(obj: object, msg: string): void;
}

/**
 * Recurring jobs (mailbox poll, SLA check, cleanups …). Each tick enqueues the job unless one of
 * that type is still queued or running, so a slow job never piles up copies. The work itself runs
 * in the job runner, with its retries and log.
 */
export class Scheduler {
  private readonly runner: JobRunner;
  private readonly log: Logger;
  private readonly schedules: Schedule[] = [];
  private readonly timers: NodeJS.Timeout[] = [];

  constructor(runner: JobRunner, log: Logger) {
    this.runner = runner;
    this.log = log;
  }

  every<T extends JobType>(type: T, everyMs: number, payload: JobTypes[T]): void {
    this.schedules.push({ type, everyMs, payload });
  }

  /** Enqueue every due schedule now (also used at start, so daily jobs do not wait a day). */
  async tickAll(): Promise<void> {
    for (const schedule of this.schedules) await this.tick(schedule);
  }

  start(): void {
    if (this.timers.length > 0) return;
    void this.tickAll();
    for (const schedule of this.schedules) {
      const timer = setInterval(() => void this.tick(schedule), schedule.everyMs);
      timer.unref();
      this.timers.push(timer);
    }
  }

  stop(): void {
    for (const timer of this.timers.splice(0)) clearInterval(timer);
  }

  private async tick(schedule: Schedule): Promise<void> {
    try {
      if (await this.runner.hasPending(schedule.type)) return;
      await this.runner.enqueue(schedule.type, schedule.payload);
    } catch (error) {
      this.log.error({ err: error, type: schedule.type }, 'scheduler could not enqueue job');
    }
  }
}
