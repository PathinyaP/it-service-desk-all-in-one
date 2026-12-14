import { DEFAULT_ROLES } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { helpFor } from './help.ts';
import { t } from './i18n.ts';

const perms = (role: keyof typeof DEFAULT_ROLES): string[] => [...DEFAULT_ROLES[role].permissions];
const ids = (permissions: string[]) =>
  helpFor(permissions).map((s) => [s.workspace, s.topics.map((topic) => topic.id)]);

describe('helpFor', () => {
  it('a requester sees only portal help, without asset or review topics', () => {
    expect(ids([])).toEqual([
      ['portal', ['report', 'request', 'tickets', 'kb', 'approvals', 'profile']],
    ]);
  });

  it('follows the workspaces of the seeded roles', () => {
    for (const role of Object.keys(DEFAULT_ROLES) as (keyof typeof DEFAULT_ROLES)[]) {
      expect(helpFor(perms(role)).map((s) => s.workspace)[0]).toBe('portal');
    }
    expect(helpFor(perms('admin')).map((s) => s.workspace)).toEqual(['portal', 'agent', 'admin']);
  });

  it('hides a topic without its permission', () => {
    const agent = helpFor(['ticket.read.team']).find((s) => s.workspace === 'agent');
    expect(agent?.topics.map((topic) => topic.id)).not.toContain('budget');
  });

  it('every topic has English text', () => {
    for (const section of helpFor(perms('admin'))) {
      for (const topic of section.topics) {
        expect(topic.title()).not.toContain('help.');
        expect(topic.body()).not.toContain('help.');
      }
    }
    expect(t('common:help.title')).toBe('Help');
  });
});
