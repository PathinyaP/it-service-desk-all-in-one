import { DEFAULT_ROLES } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { afterSignIn, landingFor, workspacesFor } from './workspaces.ts';

const perms = (role: keyof typeof DEFAULT_ROLES): string[] => [...DEFAULT_ROLES[role].permissions];

describe('workspaces by permission (seeded roles)', () => {
  it.each([
    ['requester', ['portal'], '/portal'],
    ['approver', ['portal'], '/portal'],
    ['agent', ['portal', 'agent'], '/agent'],
    ['team_lead', ['portal', 'agent'], '/agent'],
    ['admin', ['portal', 'agent', 'admin'], '/agent'],
    ['auditor', ['portal', 'agent', 'admin'], '/agent'],
    ['budget_admin', ['portal', 'agent', 'admin'], '/agent'],
    ['finance_viewer', ['portal', 'agent'], '/agent'],
  ] as const)('%s → %j, lands on %s', (role, workspaces, landing) => {
    expect(workspacesFor(perms(role))).toEqual(workspaces);
    expect(landingFor(perms(role))).toBe(landing);
  });

  it('a settings-only admin lands on admin', () => {
    expect(landingFor(['settings.write'])).toBe('/admin');
  });
});

describe('afterSignIn', () => {
  it('keeps same-site paths', () => {
    expect(afterSignIn('/agent/tickets?x=1', [])).toBe('/agent/tickets?x=1');
  });

  it.each(['https://evil.test/', '//evil.test', '/\\evil.test', 'javascript:alert(1)', ''])(
    'ignores %s',
    (redirect) => {
      expect(afterSignIn(redirect, [])).toBe('/portal');
    },
  );

  it('uses the landing page without a redirect', () => {
    expect(afterSignIn(undefined, ['ticket.read.team'])).toBe('/agent');
  });
});
