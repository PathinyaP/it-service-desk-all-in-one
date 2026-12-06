import { z } from 'zod';
import { timeZoneSchema } from './org.ts';

/** Own profile (`/api/v1/me`). Email, department and roles are changed by an administrator. */

export const profileSchema = z.object({
  id: z.string(),
  email: z.string().nullable(),
  displayName: z.string(),
  firstName: z.string().nullable(),
  lastName: z.string().nullable(),
  jobTitle: z.string().nullable(),
  phone: z.string().nullable(),
  locale: z.string(),
  timeZone: z.string(),
  departmentName: z.string().nullable(),
  locationName: z.string().nullable(),
  managerName: z.string().nullable(),
  roles: z.array(z.object({ key: z.string(), name: z.string() })),
  teams: z.array(z.object({ id: z.string(), name: z.string() })),
  mfaEnrolled: z.boolean(),
  /** MFA is required for one of the user's roles (it cannot be turned off). */
  mfaRequired: z.boolean(),
  recoveryCodesLeft: z.number().int(),
});
export type Profile = z.infer<typeof profileSchema>;

export const profileUpdateSchema = z
  .object({
    displayName: z.string().trim().min(1).max(200),
    phone: z
      .string()
      .trim()
      .max(50)
      .transform((value) => (value === '' ? null : value))
      .nullable(),
    /** Must be an available language (`GET /api/v1/i18n/languages`). */
    locale: z.string().trim().min(2).max(20),
    timeZone: timeZoneSchema,
  })
  .partial();
export type ProfileUpdate = z.input<typeof profileUpdateSchema>;

// --- notification preferences (read by the notification rules in M10) ---

export const NOTIFICATION_CHANNELS = ['email', 'inApp'] as const;
export type NotificationChannel = (typeof NOTIFICATION_CHANNELS)[number];

export const NOTIFICATION_EVENTS = [
  'ticketAssigned',
  'ticketCreatedInTeam',
  'requesterReplied',
  'agentReplied',
  'ticketStatusChanged',
  'approvalRequested',
  'slaWarning',
] as const;
export type NotificationEvent = (typeof NOTIFICATION_EVENTS)[number];

/** `UserPreference.key` of one switch, e.g. `notify.email.ticketAssigned`. */
export function notificationPreferenceKey(
  channel: NotificationChannel,
  event: NotificationEvent,
): string {
  return `notify.${channel}.${event}`;
}

const channelSwitches = z.object(
  Object.fromEntries(NOTIFICATION_EVENTS.map((event) => [event, z.boolean()])) as Record<
    NotificationEvent,
    z.ZodBoolean
  >,
);

/** Every event × channel switch; all on by default. */
export const notificationPreferencesSchema = z.object({
  email: channelSwitches,
  inApp: channelSwitches,
});
export type NotificationPreferences = z.infer<typeof notificationPreferencesSchema>;

export function defaultNotificationPreferences(): NotificationPreferences {
  const all = Object.fromEntries(NOTIFICATION_EVENTS.map((event) => [event, true])) as Record<
    NotificationEvent,
    boolean
  >;
  return { email: { ...all }, inApp: { ...all } };
}
