import { BaseRepository } from '@itdesk/db';

export interface JobRow {
  id: string;
  type: string;
  payload: string;
  attempts: number;
  maxAttempts: number;
}

const jobSelect = {
  id: true,
  type: true,
  payload: true,
  attempts: true,
  maxAttempts: true,
} as const;

/** `Job` table access for the DB queue (ADR-003). */
export class JobRepository extends BaseRepository {
  async enqueue(job: { type: string; payload: string; runAt: Date; maxAttempts: number }) {
    const id = this.newId();
    await this.db.job.create({ data: { id, ...job, status: 'QUEUED' } });
    return id;
  }

  async hasPending(type: string): Promise<boolean> {
    return (
      (await this.db.job.count({ where: { type, status: { in: ['QUEUED', 'RUNNING'] } } })) > 0
    );
  }

  /**
   * Claim one due job. Portable on all three DBs: read a few candidates, then a conditional
   * `updateMany` that only succeeds if the row is still claimable — if another worker won the race,
   * the count is 0 and the next candidate is tried. A RUNNING job whose lease ran out (crashed
   * worker) is claimable again.
   */
  async claimNext(workerId: string, now: Date, leaseMs: number): Promise<JobRow | null> {
    const claimable = {
      OR: [
        { status: 'QUEUED', runAt: { lte: now } },
        { status: 'RUNNING', lockedUntil: { lt: now } },
      ],
    };
    const candidates = await this.db.job.findMany({
      where: claimable,
      orderBy: [{ runAt: 'asc' }, { id: 'asc' }],
      take: 5,
      select: { id: true },
    });
    for (const { id } of candidates) {
      const claimed = await this.db.job.updateMany({
        where: { id, ...claimable },
        data: {
          status: 'RUNNING',
          lockedBy: workerId,
          lockedUntil: new Date(now.getTime() + leaseMs),
          attempts: { increment: 1 },
        },
      });
      if (claimed.count === 1) {
        return this.db.job.findUniqueOrThrow({ where: { id }, select: jobSelect });
      }
    }
    return null;
  }

  async complete(id: string, workerId: string): Promise<void> {
    await this.db.job.updateMany({
      where: { id, lockedBy: workerId },
      data: { status: 'DONE', lockedBy: null, lockedUntil: null, lastError: null },
    });
  }

  /** Back to the queue at `retryAt`, or DEAD when `retryAt` is null (attempts used up). */
  async fail(id: string, workerId: string, error: string, retryAt: Date | null): Promise<void> {
    await this.db.job.updateMany({
      where: { id, lockedBy: workerId },
      data: {
        status: retryAt ? 'QUEUED' : 'DEAD',
        ...(retryAt ? { runAt: retryAt } : {}),
        lockedBy: null,
        lockedUntil: null,
        lastError: error,
      },
    });
  }

  /** Finished jobs are only history; dead ones are kept for an admin to look at. */
  async purgeDone(before: Date): Promise<number> {
    const result = await this.db.job.deleteMany({
      where: { status: 'DONE', updatedAt: { lt: before } },
    });
    return result.count;
  }
}
