import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  notificationPreferencesSchema,
  profileSchema,
  type NotificationChannel,
  type NotificationEvent,
  type NotificationPreferences,
  type ProfileUpdate,
  type SessionInfo,
} from '@itdesk/shared';
import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { apiGet, apiSend } from './api.ts';
import { storeLocale } from './languages.ts';
import { SESSION_KEY } from './session.ts';

export const profileQuery = queryOptions({
  queryKey: ['profile'],
  queryFn: ({ signal }) => apiGet('/api/v1/me', profileSchema, signal),
});

export const notificationsQuery = queryOptions({
  queryKey: ['profile', 'notifications'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/me/notifications', notificationPreferencesSchema, signal),
});

export function saveProfile(update: ProfileUpdate) {
  return apiSend('PATCH', '/api/v1/me', update, profileSchema);
}

/** A copy with one switch changed. */
export function withSwitch(
  prefs: NotificationPreferences,
  channel: NotificationChannel,
  event: NotificationEvent,
  on: boolean,
): NotificationPreferences {
  return { ...prefs, [channel]: { ...prefs[channel], [event]: on } };
}

/** Rows of the notification matrix: every event with its switch per channel. */
export function notificationRows(prefs: NotificationPreferences) {
  return NOTIFICATION_EVENTS.map((event) => ({
    event,
    switches: NOTIFICATION_CHANNELS.map((channel) => ({ channel, on: prefs[channel][event] })),
  }));
}

/**
 * Switch the UI language: kept on this device, and on the profile when signed in (so it follows
 * the user to other devices and to emails). The page then reloads so every text follows.
 */
export async function changeLanguage(queryClient: QueryClient, code: string): Promise<void> {
  storeLocale(code);
  const session = queryClient.getQueryData<SessionInfo | null>(SESSION_KEY);
  if (session?.status === 'ok') {
    try {
      await saveProfile({ locale: code });
    } catch {
      // The device choice still applies; the profile keeps its language.
    }
  }
  window.location.reload();
}
