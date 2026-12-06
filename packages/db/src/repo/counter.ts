import type { DbTx } from '../client.ts';
import { BaseRepository, isUniqueViolation } from './base.ts';

const MAX_ATTEMPTS = 5;

/**
 * Human-friendly sequence numbers (ticket numbers) from the `Counter` table — portable, no DB
 * sequences. `next()` increments with an UPDATE first: the row lock serialises concurrent callers on
 * SQL Server/PostgreSQL, and SQLite allows one writer at a time anyway. The first call for a key
 * inserts the row; if two callers race on that insert, the loser retries.
 */
export class CounterRepository extends BaseRepository {
  async next(key: string): Promise<number> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.transaction((tx) => nextInTx(tx, key));
      } catch (error) {
        if (!isUniqueViolation(error) || attempt >= MAX_ATTEMPTS) throw error;
      }
    }
  }

  /** Use inside an existing transaction (e.g. ticket create), so the number rolls back with it. */
  nextInTransaction(tx: DbTx, key: string): Promise<number> {
    return nextInTx(tx, key);
  }

  async current(key: string): Promise<number> {
    const row = await this.db.counter.findUnique({ where: { key } });
    return row?.value ?? 0;
  }
}

async function nextInTx(tx: DbTx, key: string): Promise<number> {
  const updated = await tx.counter.updateMany({
    where: { key },
    data: { value: { increment: 1 } },
  });
  if (updated.count === 0) {
    await tx.counter.create({ data: { key, value: 1 } });
    return 1;
  }
  const row = await tx.counter.findUniqueOrThrow({ where: { key } });
  return row.value;
}
