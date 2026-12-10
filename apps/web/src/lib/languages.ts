import {
  adminLanguageListSchema,
  languageListSchema,
  matchLocale,
  SOURCE_LOCALE,
  type LanguageList,
  type LanguageMeta,
} from '@itdesk/shared';
import meta from '../../../../locales/_meta.json';
import { queryOptions } from '@tanstack/react-query';
import { apiGet } from './api.ts';

/** localStorage key for the chosen UI language (before sign-in, and until profiles land in M4). */
export const LOCALE_STORAGE_KEY = 'itdesk.locale';

/** Languages shipped in `locales/`: used when the API cannot be reached. */
export function bundledLanguages(): LanguageList {
  return {
    languages: meta.languages.map((l) => ({
      ...l,
      direction: l.direction === 'rtl' ? 'rtl' : 'ltr',
    })),
    defaultLocale: SOURCE_LOCALE,
  };
}

/** Languages users may pick (files + languages an admin enabled), from the API. */
export const languagesQuery = {
  queryKey: ['i18n', 'languages'],
  queryFn: async ({ signal }: { signal: AbortSignal }): Promise<LanguageList> => {
    try {
      return await apiGet('/api/v1/i18n/languages', languageListSchema, signal);
    } catch {
      return bundledLanguages();
    }
  },
  staleTime: 5 * 60_000,
} as const;

/** The switcher is only useful with a choice (docs/07-i18n.md §3, step 5). */
export function showLanguageSwitcher(languages: readonly LanguageMeta[]): boolean {
  return languages.length >= 2;
}

export function storedLocale(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null; // storage blocked
  }
}

export function storeLocale(code: string): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, code);
  } catch {
    // not saved; applies until reload
  }
}

export interface LocaleCandidates {
  /** Chosen with the switcher on this device. */
  stored: string | null;
  /** The signed-in user's profile language. */
  userLocale?: string | null | undefined;
  /** `navigator.languages`. */
  browser: readonly string[];
}

/**
 * UI language (docs/07-i18n.md §4): choice on this device → user preference → browser →
 * organisation default → English. Only available languages are picked (`th-TH` matches `th`).
 */
export function chooseLocale(candidates: LocaleCandidates, list: LanguageList): string {
  const codes = list.languages.map((l) => l.code);
  return (
    matchLocale(
      [candidates.stored, candidates.userLocale, ...candidates.browser, list.defaultLocale],
      codes,
    ) ?? SOURCE_LOCALE
  );
}

/** Text direction of a language (`rtl` for Arabic, Hebrew …). */
export function directionOf(code: string, list: LanguageList): 'ltr' | 'rtl' {
  return list.languages.find((l) => l.code === code)?.direction ?? 'ltr';
}

/** Admin → Languages; the key matches `useCrud('languages')` so saves refresh it. */
export const adminLanguagesQuery = queryOptions({
  queryKey: ['languages'],
  queryFn: async ({ signal }) =>
    (await apiGet('/api/v1/languages', adminLanguageListSchema, signal)).items,
});
