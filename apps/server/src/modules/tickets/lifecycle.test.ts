import { describe, expect, it } from 'vitest';
import {
  canMove,
  formatTicketNumber,
  lifecycleStamps,
  ticketCounterKey,
  yearIn,
} from './lifecycle.ts';

describe('status moves', () => {
  it.each([
    ['NEW', 'OPEN', true],
    ['NEW', 'CLOSED', false],
    ['OPEN', 'OPEN', true],
    ['OPEN', 'NEW', false],
    ['PENDING', 'OPEN', true],
    ['RESOLVED', 'OPEN', true],
    ['RESOLVED', 'CLOSED', true],
    ['RESOLVED', 'CANCELLED', false],
    ['CLOSED', 'OPEN', false],
    ['CANCELLED', 'NEW', false],
  ] as const)('%s → %s: %s', (from, to, ok) => {
    expect(canMove(from, to)).toBe(ok);
  });
});

describe('ticket numbers', () => {
  it('formats prefix, year and five digits', () => {
    expect(formatTicketNumber('INC', 2026, 42)).toBe('INC-2026-00042');
    expect(formatTicketNumber('REQ', 2026, 123_456)).toBe('REQ-2026-123456');
    expect(ticketCounterKey('SERVICE_REQUEST', 2027)).toBe('ticket:SERVICE_REQUEST:2027');
  });

  it('takes the year in the organisation time zone', () => {
    // 31 Dec 2026 18:00 UTC is already 1 Jan 2027 in Bangkok (UTC+7).
    const at = new Date('2026-12-31T18:00:00Z');
    expect(yearIn('Asia/Bangkok', at)).toBe(2027);
    expect(yearIn('UTC', at)).toBe(2026);
  });
});

describe('lifecycle timestamps', () => {
  const now = new Date('2026-12-07T10:00:00Z');
  it('stamps resolve, close and reopen', () => {
    expect(lifecycleStamps('OPEN', 'RESOLVED', now)).toEqual({ resolvedAt: now, closedAt: null });
    expect(lifecycleStamps('RESOLVED', 'CLOSED', now)).toEqual({ closedAt: now });
    expect(lifecycleStamps('RESOLVED', 'OPEN', now)).toEqual({ resolvedAt: null });
    expect(lifecycleStamps('NEW', 'OPEN', now)).toEqual({});
  });
});
