import { defaultNotificationPreferences, NOTIFICATION_EVENTS } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { notificationRows, withSwitch } from './profile.ts';

describe('notification switches', () => {
  it('changes one switch without touching the rest or the original', () => {
    const start = defaultNotificationPreferences();
    const next = withSwitch(start, 'email', 'slaWarning', false);
    expect(next.email.slaWarning).toBe(false);
    expect(next.inApp.slaWarning).toBe(true);
    expect(next.email.ticketAssigned).toBe(true);
    expect(start.email.slaWarning).toBe(true);
  });

  it('lists every event with an email and an in-app switch', () => {
    const prefs = withSwitch(defaultNotificationPreferences(), 'inApp', 'agentReplied', false);
    const rows = notificationRows(prefs);
    expect(rows.map((r) => r.event)).toEqual([...NOTIFICATION_EVENTS]);
    expect(rows.find((r) => r.event === 'agentReplied')?.switches).toEqual([
      { channel: 'email', on: true },
      { channel: 'inApp', on: false },
    ]);
  });
});
