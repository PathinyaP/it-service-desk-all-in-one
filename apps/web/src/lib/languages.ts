import { SOURCE_LOCALE } from '@itdesk/shared';
import meta from '../../../../locales/_meta.json';

export interface LanguageOption {
  code: string;
  nativeName: string;
}

/** localStorage key for the chosen UI language (before sign-in, and until profiles land in M4). */
export const LOCALE_STORAGE_KEY = 'itdesk.locale';

/**
 * Languages bundled in `locales/`. The next M3 task adds languages enabled in the database
 * (`Language` table) — this list is the starting point.
 */
export function bundledLanguages(): LanguageOption[] {
  return meta.languages.map(({ code, nativeName }) => ({ code, nativeName }));
}

/** The switcher is only useful with a choice (docs/07-i18n.md §3, step 5). */
export function showLanguageSwitcher(languages: readonly LanguageOption[]): boolean {
  return languages.length >= 2;
}

export function storedLocale(languages: readonly LanguageOption[]): string {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    // storage blocked
  }
  return languages.some((l) => l.code === stored) && stored ? stored : SOURCE_LOCALE;
}
