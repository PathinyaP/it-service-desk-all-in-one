import { setupStatusSchema, type SetupStatus } from '@itdesk/shared';
import { apiGet } from './api.ts';

export const SETUP_KEY = ['setup'] as const;

/** First run? Asked once per page load; an API error counts as "no" so sign-in still works. */
export const setupStatusQuery = {
  queryKey: SETUP_KEY,
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<SetupStatus> => {
    try {
      return await apiGet('/api/v1/setup', setupStatusSchema, signal);
    } catch {
      return { required: false };
    }
  },
  staleTime: Infinity,
} as const;

/** Where the wizard continues after the administrator account exists. */
export const SETUP_ORGANISATION_PATH = '/setup/organisation';

/** Organisation settings the wizard's second step edits. */
export const ORGANISATION_SETTINGS = [
  'general.orgName',
  'general.defaultLocale',
  'general.timeZone',
] as const;

const FALLBACK_TIME_ZONES = ['Asia/Bangkok', 'UTC'];

/**
 * IANA time zones for the picker (sorted), always including `current` and UTC. Browsers without
 * `Intl.supportedValuesOf` get a short list.
 */
export function timeZoneOptions(current: string | undefined): string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = FALLBACK_TIME_ZONES;
  }
  const all = new Set([...zones, 'UTC', ...(current ? [current] : [])]);
  return [...all].sort((a, b) => a.localeCompare(b));
}

/** The browser's time zone, a good first guess for the organisation's. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}
