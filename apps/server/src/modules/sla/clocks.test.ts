import type { SlaPolicy, WorkingHours } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import type { SlaFacts } from '../tickets/repo.ts';
import { nextState, type ClockRow } from './clocks.ts';
import { matchPolicy } from './policies.ts';
import type { CalendarSpec } from './time.ts';

const hours: WorkingHours['mon'] = [{ start: '08:30', end: '17:30' }];
const cal: CalendarSpec = {
  timeZone: 'Asia/Bangkok',
  workingHours: { mon: hours, tue: hours, wed: hours, thu: hours, fri: hours, sat: [], sun: [] },
  holidays: new Set(),
};
/** Bangkok wall clock; 2027-03-01 is a Monday. */
const bkk = (local: string) => new Date(`${local}:00+07:00`);

const policy: SlaPolicy = {
  id: 'p',
  name: 'Standard',
  sortOrder: 10,
  calendarId: 'c',
  isActive: true,
  conditions: {
    types: [],
    priorities: [],
    categoryIds: [],
    serviceIds: [],
    locationIds: [],
    vipOnly: false,
  },
  targets: [
    { priority: 'P3', metric: 'RESOLUTION', targetMinutes: 240, warnPercent: 75 },
    { priority: 'P1', metric: 'RESOLUTION', targetMinutes: 60, warnPercent: 75 },
  ],
  escalations: {
    warning: { raisePriority: false, reassignTeamId: null },
    breach: { raisePriority: false, reassignTeamId: null },
  },
};

const facts = (over: Partial<SlaFacts>): SlaFacts =>
  ({
    id: 't',
    type: 'INCIDENT',
    priority: 'P3',
    statusCategory: 'OPEN',
    categoryId: null,
    serviceId: null,
    locationId: null,
    requesterIsVip: false,
    firstRespondedAt: null,
    resolvedAt: null,
    createdAt: bkk('2027-03-01T16:00'),
    ...over,
  }) as SlaFacts;

const clock = (over: Partial<ClockRow> = {}): ClockRow => ({
  id: 'k',
  ticketId: 't',
  policyId: 'p',
  metric: 'RESOLUTION',
  targetMinutes: 240,
  startedAt: bkk('2027-03-01T16:00'),
  pausedAt: null,
  pausedMinutes: 0,
  dueAt: bkk('2027-03-02T11:00'),
  stoppedAt: null,
  breached: false,
  warnedAt: null,
  ...over,
});

const at = bkk('2027-03-02T10:00');

describe('nextState', () => {
  it('no change while the ticket runs as before', () => {
    expect(nextState(clock(), facts({}), policy, cal, at, true)).toBeNull();
  });

  it('pauses in PENDING, resumes with the paused business time added', () => {
    expect(nextState(clock(), facts({ statusCategory: 'PENDING' }), policy, cal, at, true)).toEqual(
      { pausedAt: at },
    );
    const paused = clock({ pausedAt: bkk('2027-03-01T17:00') });
    expect(nextState(paused, facts({}), policy, cal, at, true)).toEqual({
      pausedAt: null,
      pausedMinutes: 120,
      dueAt: bkk('2027-03-02T13:00'),
    });
  });

  it('stops at resolution; late means breached', () => {
    const resolvedAt = bkk('2027-03-02T12:00');
    expect(
      nextState(clock(), facts({ statusCategory: 'RESOLVED', resolvedAt }), policy, cal, at, true),
    ).toEqual({ stoppedAt: resolvedAt, pausedAt: null, pausedMinutes: 0, breached: true });
  });

  it('first response stops when the desk answers, whatever the status', () => {
    const answered = bkk('2027-03-01T16:30');
    expect(
      nextState(
        clock({ metric: 'FIRST_RESPONSE', targetMinutes: 60 }),
        facts({ firstRespondedAt: answered }),
        policy,
        cal,
        at,
        true,
      ),
    ).toMatchObject({ stoppedAt: answered, breached: false });
  });

  it('reopen restarts resolution; time while resolved is not counted', () => {
    const stopped = clock({ stoppedAt: bkk('2027-03-01T17:00') });
    expect(nextState(stopped, facts({}), policy, cal, at, true)).toEqual({
      stoppedAt: null,
      pausedMinutes: 120,
      dueAt: bkk('2027-03-02T13:00'),
    });
  });

  it('priority change moves the target when the setting is on', () => {
    const warned = clock({ warnedAt: bkk('2027-03-02T09:00') });
    expect(nextState(warned, facts({ priority: 'P1' }), policy, cal, at, true)).toEqual({
      targetMinutes: 60,
      dueAt: bkk('2027-03-01T17:00'),
    });
    expect(nextState(warned, facts({ priority: 'P1' }), policy, cal, at, false)).toBeNull();
  });
});

describe('matchPolicy', () => {
  const vip = {
    ...policy,
    id: 'vip',
    conditions: { ...policy.conditions, vipOnly: true, types: ['INCIDENT' as const] },
  };
  it('first active match wins; empty lists match everything', () => {
    expect(matchPolicy([vip, policy], facts({ requesterIsVip: true }))?.id).toBe('vip');
    expect(matchPolicy([vip, policy], facts({}))?.id).toBe('p');
    expect(
      matchPolicy([vip, policy], facts({ requesterIsVip: true, type: 'SERVICE_REQUEST' }))?.id,
    ).toBe('p');
    expect(matchPolicy([{ ...vip, isActive: false }], facts({ requesterIsVip: true }))).toBeNull();
  });
});
