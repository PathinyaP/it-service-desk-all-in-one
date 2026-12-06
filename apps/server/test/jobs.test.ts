// DB job queue (ADR-003) against the real database: claim, retry back-off, dead jobs, stale
// leases, two workers, the scheduler and the cleanup. Runs on all three databases in CI.
import { createDatabase, type Database } from '@itdesk/db';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { JobRepository } from '../src/core/jobs/repo.ts';
import { JobRunner, PermanentJobError, retryDelayMs } from '../src/core/jobs/runner.ts';
import { Scheduler } from '../src/core/jobs/scheduler.ts';

declare module '../src/core/jobs/runner.ts' {
  interface JobTypes {
    'zztest.work': { n: number };
    'zztest.flaky': Record<string, never>;
    'zztest.broken': Record<string, never>;
    'zztest.tick': Record<string, never>;
  }
}

const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
let database: Database;
let repo: JobRepository;
let clock: Date;

function runner() {
  return new JobRunner({ repo, logger: silent, now: () => clock });
}

const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

const job = (id: string) => database.client.job.findUniqueOrThrow({ where: { id } });

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  repo = new JobRepository(database);
});

beforeEach(async () => {
  await database.client.job.deleteMany({});
  // Whole seconds: SQL Server datetime precision is fine with that on every provider.
  clock = new Date(Math.floor(Date.now() / 1000) * 1000);
});

afterAll(async () => {
  await database.client.job.deleteMany({});
  await database.disconnect();
});

describe('job runner', () => {
  it('runs a due job with its payload and marks it done', async () => {
    const worker = runner();
    const seen: number[] = [];
    worker.register('zztest.work', ({ n }) => {
      seen.push(n);
      return Promise.resolve();
    });
    const id = await worker.enqueue('zztest.work', { n: 42 });
    const later = await worker.enqueue(
      'zztest.work',
      { n: 7 },
      { runAt: new Date(clock.getTime() + 60_000) },
    );

    expect(await worker.runOnce()).toBe(1);
    expect(seen).toEqual([42]);
    expect(await job(id)).toMatchObject({ status: 'DONE', attempts: 1, lockedBy: null });
    expect((await job(later)).status).toBe('QUEUED');

    advance(60_000);
    expect(await worker.runOnce()).toBe(1);
    expect(seen).toEqual([42, 7]);
  });

  it('retries with back-off, then marks the job DEAD', async () => {
    const worker = runner();
    let calls = 0;
    worker.register('zztest.flaky', () => {
      calls += 1;
      return Promise.reject(new Error(`attempt ${String(calls)} failed`));
    });
    const id = await worker.enqueue('zztest.flaky', {}, { maxAttempts: 3 });

    await worker.runOnce();
    let row = await job(id);
    expect(row).toMatchObject({ status: 'QUEUED', attempts: 1, lastError: 'attempt 1 failed' });
    expect(row.runAt.getTime()).toBe(clock.getTime() + retryDelayMs(1));

    expect(await worker.runOnce()).toBe(0); // not due yet
    advance(retryDelayMs(1));
    await worker.runOnce();
    row = await job(id);
    expect(row).toMatchObject({ status: 'QUEUED', attempts: 2 });
    expect(row.runAt.getTime()).toBe(clock.getTime() + retryDelayMs(2));

    advance(retryDelayMs(2));
    await worker.runOnce();
    expect(await job(id)).toMatchObject({
      status: 'DEAD',
      attempts: 3,
      lastError: 'attempt 3 failed',
    });
    advance(3_600_000);
    expect(await worker.runOnce()).toBe(0);
    expect(calls).toBe(3);
  });

  it('a permanent error or an unknown job type goes DEAD at once', async () => {
    const worker = runner();
    worker.register('zztest.broken', () => Promise.reject(new PermanentJobError('bad payload')));
    const broken = await worker.enqueue('zztest.broken', {});
    const unknown = await worker.enqueue('zztest.tick', {});
    expect(await worker.runOnce()).toBe(2);
    expect(await job(broken)).toMatchObject({
      status: 'DEAD',
      attempts: 1,
      lastError: 'bad payload',
    });
    expect(await job(unknown)).toMatchObject({ status: 'DEAD', attempts: 1 });
    expect((await job(unknown)).lastError).toContain('No handler');
  });

  it('a job whose worker died is claimed again after the lease', async () => {
    const worker = runner();
    let calls = 0;
    worker.register('zztest.work', () => {
      calls += 1;
      return Promise.resolve();
    });
    const id = await worker.enqueue('zztest.work', { n: 1 });
    expect(await repo.claimNext('crashed-worker', clock, 10_000)).toMatchObject({
      id,
      attempts: 1,
    });

    expect(await worker.runOnce()).toBe(0); // still leased
    advance(10_001);
    expect(await worker.runOnce()).toBe(1);
    expect(calls).toBe(1);
    expect(await job(id)).toMatchObject({ status: 'DONE', attempts: 2 });
    // The crashed worker cannot overwrite the result afterwards.
    await repo.fail(id, 'crashed-worker', 'late', null);
    expect((await job(id)).status).toBe('DONE');
  });

  it('two workers never run the same job twice', async () => {
    const counts = new Map<number, number>();
    const workers = [runner(), runner()];
    for (const worker of workers) {
      worker.register('zztest.work', ({ n }) => {
        counts.set(n, (counts.get(n) ?? 0) + 1);
        return Promise.resolve();
      });
    }
    for (let n = 0; n < 8; n += 1) await workers[0]?.enqueue('zztest.work', { n });
    const ran = await Promise.all(workers.map((worker) => worker.runOnce()));
    expect(ran.reduce((a, b) => a + b, 0)).toBe(8);
    expect([...counts.values()].every((count) => count === 1)).toBe(true);
    expect(counts.size).toBe(8);
  });

  it('back-off doubles from 30 s and stops at 1 h', () => {
    expect([1, 2, 3, 4].map(retryDelayMs)).toEqual([30_000, 60_000, 120_000, 240_000]);
    expect(retryDelayMs(20)).toBe(3_600_000);
  });
});

describe('scheduler', () => {
  it('enqueues a recurring job only when none is pending', async () => {
    const worker = runner();
    worker.register('zztest.tick', () => Promise.resolve());
    const scheduler = new Scheduler(worker, silent);
    scheduler.every('zztest.tick', 60_000, {});

    await scheduler.tickAll();
    await scheduler.tickAll();
    expect(await database.client.job.count({ where: { type: 'zztest.tick' } })).toBe(1);

    await worker.runOnce();
    await scheduler.tickAll();
    expect(
      await database.client.job.count({ where: { type: 'zztest.tick', status: 'QUEUED' } }),
    ).toBe(1);
  });
});

describe('cleanup', () => {
  it('purges finished jobs and keeps dead ones', async () => {
    const worker = runner();
    worker.register('zztest.work', () => Promise.resolve());
    worker.register('zztest.broken', () => Promise.reject(new PermanentJobError('no')));
    const done = await worker.enqueue('zztest.work', { n: 1 });
    const dead = await worker.enqueue('zztest.broken', {});
    await worker.runOnce();

    expect(await repo.purgeDone(new Date(Date.now() - 60_000))).toBe(0);
    expect(await repo.purgeDone(new Date(Date.now() + 60_000))).toBe(1);
    expect(await database.client.job.count({ where: { id: done } })).toBe(0);
    expect((await job(dead)).status).toBe('DEAD');
  });
});
