import type { JobRunner } from '../../core/jobs/runner.ts';
import type { Scheduler } from '../../core/jobs/scheduler.ts';
import type { IdentityRepository } from './repo.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'identity.cleanup': Record<string, never>;
  }
}

/** Ended sessions/reset links are kept this long (logins themselves stay in the audit log). */
const KEEP_DAYS = 30;
const HOUR = 3_600_000;

export function registerIdentityJobs(
  runner: JobRunner,
  scheduler: Scheduler,
  repo: IdentityRepository,
  now: () => Date = () => new Date(),
): void {
  runner.register('identity.cleanup', async () => {
    await repo.deleteEndedSessionsAndTokens(new Date(now().getTime() - KEEP_DAYS * 24 * HOUR));
  });
  scheduler.every('identity.cleanup', HOUR, {});
}
