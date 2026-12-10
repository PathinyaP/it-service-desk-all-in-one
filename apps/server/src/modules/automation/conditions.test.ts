import { automationRuleInputSchema, parseCron, type AutomationConditions } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { conditionsMatch, cronMatches, zonedParts, type Facts } from './conditions.ts';

const facts: Facts = {
  type: 'INCIDENT',
  priority: 'P3',
  impact: 'MEDIUM',
  urgency: 'MEDIUM',
  statusCategory: 'NEW',
  source: 'EMAIL',
  teamId: 'team-1',
  categoryId: null,
  serviceId: null,
  assigneeId: null,
  requesterDepartmentId: 'dep-1',
  requesterVip: true,
  text: 'printer on floor 3 is jammed',
  hourOfDay: 9,
  idleHours: 30,
};

const rule = (groups: AutomationConditions['groups'], match: 'ALL' | 'ANY' = 'ALL') => ({
  match,
  groups,
});

describe('conditionsMatch', () => {
  it('no groups always matches', () => {
    expect(conditionsMatch(rule([]), facts)).toBe(true);
  });

  it('checks each operator', () => {
    const one = (c: AutomationConditions['groups'][number]['conditions'][number]) =>
      conditionsMatch(rule([{ match: 'ALL', conditions: [c] }]), facts);
    expect(one({ field: 'type', op: 'equals', value: 'INCIDENT' })).toBe(true);
    expect(one({ field: 'assigneeId', op: 'equals', value: null })).toBe(true);
    expect(one({ field: 'teamId', op: 'notEquals', value: 'team-1' })).toBe(false);
    expect(one({ field: 'priority', op: 'in', value: ['P1', 'P2'] })).toBe(false);
    expect(one({ field: 'priority', op: 'notIn', value: ['P1', 'P2'] })).toBe(true);
    expect(one({ field: 'text', op: 'contains', value: ' Printer ' })).toBe(true);
    expect(one({ field: 'text', op: 'notContains', value: 'vpn' })).toBe(true);
    expect(one({ field: 'requesterVip', op: 'equals', value: true })).toBe(true);
    expect(one({ field: 'idleHours', op: 'gte', value: 24 })).toBe(true);
    expect(one({ field: 'hourOfDay', op: 'lte', value: 8 })).toBe(false);
  });

  it('combines groups and conditions with ALL / ANY', () => {
    const yes = { field: 'source', op: 'equals', value: 'EMAIL' } as const;
    const no = { field: 'source', op: 'equals', value: 'PORTAL' } as const;
    expect(conditionsMatch(rule([{ match: 'ALL', conditions: [yes, no] }]), facts)).toBe(false);
    expect(conditionsMatch(rule([{ match: 'ANY', conditions: [yes, no] }]), facts)).toBe(true);
    const groups = [
      { match: 'ALL' as const, conditions: [no] },
      { match: 'ALL' as const, conditions: [yes] },
    ];
    expect(conditionsMatch(rule(groups), facts)).toBe(false);
    expect(conditionsMatch(rule(groups, 'ANY'), facts)).toBe(true);
  });
});

describe('cron', () => {
  it('parses lists, ranges, steps and Sunday as 7', () => {
    expect(parseCron('*/15 8-17 * * 1-5')?.[0]).toEqual([0, 15, 30, 45]);
    expect(parseCron('0 9 * * 7')?.[4]).toEqual([0]);
    expect(parseCron('0 9 1,15 * *')?.[2]).toEqual([1, 15]);
    for (const bad of ['', '* * * *', '60 * * * *', '5-1 * * * *', '*/0 * * * *', 'a * * * *']) {
      expect(parseCron(bad)).toBeNull();
    }
  });

  it('matches in the organisation time zone', () => {
    // 2026-12-07 is a Monday; 02:00 UTC is 09:00 in Bangkok.
    const at = zonedParts(new Date('2026-12-07T02:00:00Z'), 'Asia/Bangkok');
    expect(at).toEqual({ minute: 0, hour: 9, day: 7, month: 12, weekday: 1 });
    const cron = (expr: string) => parseCron(expr) ?? [];
    expect(cronMatches(cron('0 9 * * 1-5'), at)).toBe(true);
    expect(cronMatches(cron('0 9 * * 0,6'), at)).toBe(false);
    expect(cronMatches(cron('30 9 * * *'), at)).toBe(false);
    // Day and weekday both restricted: either one is enough.
    expect(cronMatches(cron('0 9 1 * 1'), at)).toBe(true);
    expect(cronMatches(cron('0 9 7 * *'), at)).toBe(true);
  });

  it('a schedule needs the schedule trigger and a valid cron', () => {
    const base = {
      name: 'x',
      conditions: { groups: [] },
      actions: [{ type: 'setPriority', priority: 'P1' }],
    };
    expect(automationRuleInputSchema.safeParse({ ...base, trigger: 'schedule' }).success).toBe(
      false,
    );
    expect(
      automationRuleInputSchema.safeParse({ ...base, trigger: 'schedule', cron: '0 25 * * *' })
        .success,
    ).toBe(false);
    expect(
      automationRuleInputSchema.safeParse({ ...base, trigger: 'schedule', cron: '0 9 * * 1' })
        .success,
    ).toBe(true);
    expect(
      automationRuleInputSchema.safeParse({ ...base, trigger: 'ticket.created', cron: '0 9 * * 1' })
        .success,
    ).toBe(false);
  });
});
