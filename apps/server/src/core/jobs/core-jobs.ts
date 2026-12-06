import type { JobRepository } from './repo.ts';
import type { JobRunner } from './runner.ts';
import type { Scheduler } from './scheduler.ts';

const DAY = 86_400_000;
/** Finished jobs are history only; failed (DEAD) ones stay for inspection. */
const KEEP_DONE_DAYS = 7;

export function registerCoreJobs(
  runner: JobRunner,
  scheduler: Scheduler,
  repo: JobRepository,
  now: () => Date = () => new Date(),
): void {
  runner.register('jobs.cleanup', async () => {
    await repo.purgeDone(new Date(now().getTime() - KEEP_DONE_DAYS * DAY));
  });
  scheduler.every('jobs.cleanup', DAY, {});
}
