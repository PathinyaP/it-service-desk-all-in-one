import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLES,
  PERMISSION_KEYS,
  PERMISSIONS,
  scopeAllows,
  scopeFor,
  type Actor,
} from './permissions.ts';

describe('permission constants', () => {
  it('keys are lower-case dotted names that fit the Permission.key column', () => {
    for (const key of PERMISSION_KEYS) {
      expect(key).toMatch(/^[a-z]+(\.[a-z]+)+$/);
      expect(key.length).toBeLessThanOrEqual(450);
      expect(PERMISSIONS[key].description.length).toBeGreaterThan(0);
    }
  });

  it('every default role uses known permissions without duplicates', () => {
    for (const role of Object.values(DEFAULT_ROLES)) {
      for (const key of role.permissions) expect(PERMISSION_KEYS).toContain(key);
      expect(new Set(role.permissions).size).toBe(role.permissions.length);
    }
  });

  it('admin holds every permission', () => {
    expect([...DEFAULT_ROLES.admin.permissions].sort()).toEqual([...PERMISSION_KEYS].sort());
  });

  it('auditor is read-only', () => {
    const changing = /\.(create|update|write|manage|assign|merge|delete|decide|publish)\b/;
    for (const key of DEFAULT_ROLES.auditor.permissions) expect(key).not.toMatch(changing);
  });

  it('requesters cannot see other people’s tickets or internal notes', () => {
    const perms = new Set<string>(DEFAULT_ROLES.requester.permissions);
    expect(scopeFor(perms, 'ticket.read')).toBe('own');
    expect(perms.has('ticket.internal.read')).toBe(false);
  });
});

describe('scopes', () => {
  const actor: Actor = { userId: 'u1', teamIds: ['t1'] };
  const mine = { userIds: ['u1'], teamIds: [null] };
  const myTeam = { userIds: ['u2'], teamIds: ['t1'] };
  const other = { userIds: ['u3'], teamIds: ['t9'] };

  it('picks the widest scope held', () => {
    expect(scopeFor(new Set(['ticket.read.own', 'ticket.read.team']), 'ticket.read')).toBe('team');
    expect(scopeFor(new Set(['ticket.read.all', 'ticket.read.own']), 'ticket.read')).toBe('all');
    expect(scopeFor(new Set(['ticket.update.team']), 'ticket.read')).toBeNull();
  });

  it.each([
    ['all', [true, true, true]],
    ['team', [true, true, false]],
    ['own', [true, false, false]],
    [null, [false, false, false]],
  ] as const)('scope %s allows mine/team/other = %j', (scope, expected) => {
    expect([mine, myTeam, other].map((row) => scopeAllows(scope, actor, row))).toEqual(expected);
  });
});
