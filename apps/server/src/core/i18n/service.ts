import { matchLocale, SOURCE_LOCALE, type I18nNamespace, type LanguageMeta } from '@itdesk/shared';
import { createInstance, type i18n as I18next } from 'i18next';
import type { LocaleFiles } from './files.ts';
import type { I18nRepository } from './repo.ts';

/** A translation key with its namespace: `errors:not_found`, `email:passwordReset.subject`. */
export type MessageKey = `${I18nNamespace}:${string}`;

export type MessageVars = Readonly<Record<string, string | number>>;

/**
 * Server-side translation (i18next). UI text comes from `locales/<lang>/*.json`; admin-added text
 * (`UiMessage`) overrides or extends it. Missing keys fall back to English, then to the key.
 * Values are not HTML-escaped here: callers that build HTML escape the result (see email.ts).
 */
export class I18nService {
  private readonly i18next: I18next;
  private readonly fileLanguages: LanguageMeta[];
  private dbLanguages: string[] = [];

  private constructor(i18next: I18next, fileLanguages: LanguageMeta[]) {
    this.i18next = i18next;
    this.fileLanguages = fileLanguages;
  }

  static async create(files: LocaleFiles): Promise<I18nService> {
    if (!files.resources[SOURCE_LOCALE]) {
      throw new Error(`locales/${SOURCE_LOCALE} is missing: English is the source language`);
    }
    const instance = createInstance();
    await instance.init({
      resources: files.resources,
      lng: SOURCE_LOCALE,
      fallbackLng: SOURCE_LOCALE,
      ns: Object.keys(files.resources[SOURCE_LOCALE]),
      defaultNS: 'common',
      interpolation: { escapeValue: false },
      returnNull: false,
      initAsync: false,
    });
    return new I18nService(instance, files.languages);
  }

  /** Load admin-added languages and UI text; call again after an admin changes them. */
  async loadFromDatabase(repo: I18nRepository): Promise<void> {
    const [languages, messages] = await Promise.all([repo.enabledLanguages(), repo.uiMessages()]);
    this.dbLanguages = languages.map((language) => language.code);
    for (const message of messages) {
      this.i18next.addResource(message.locale, message.namespace, message.key, message.value);
    }
  }

  /** Languages that can be chosen: English, the file languages, and enabled DB languages. */
  available(): string[] {
    const codes = new Set([SOURCE_LOCALE, ...this.fileLanguages.map((l) => l.code)]);
    for (const code of this.dbLanguages) codes.add(code);
    return [...codes];
  }

  /** Text direction for `<html dir>` (files say `rtl` for Arabic/Hebrew; default `ltr`). */
  direction(locale: string): 'ltr' | 'rtl' {
    return this.fileLanguages.find((l) => l.code === locale)?.direction ?? 'ltr';
  }

  /**
   * First available locale among the candidates (user preference, `Accept-Language` …), else the
   * organisation default when available, else English (docs/07-i18n.md §4).
   */
  resolve(candidates: readonly (string | null | undefined)[], orgDefault?: string): string {
    const available = this.available();
    return matchLocale([...candidates, orgDefault], available) ?? SOURCE_LOCALE;
  }

  t(locale: string, key: MessageKey, vars: MessageVars = {}): string {
    return this.i18next.t(key, { ...vars, lng: locale });
  }

  /** True when the key exists in the locale or its English fallback. */
  exists(locale: string, key: MessageKey): boolean {
    return this.i18next.exists(key, { lng: locale });
  }
}
