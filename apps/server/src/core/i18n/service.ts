import {
  matchLocale,
  SOURCE_LOCALE,
  type Catalogue,
  type I18nNamespace,
  type LanguageMeta,
} from '@itdesk/shared';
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
  private readonly files: LocaleFiles;
  private dbLanguages: LanguageMeta[] = [];

  private constructor(i18next: I18next, files: LocaleFiles) {
    this.i18next = i18next;
    this.files = files;
  }

  private get fileLanguages(): LanguageMeta[] {
    return this.files.languages;
  }

  static async create(files: LocaleFiles): Promise<I18nService> {
    if (!files.resources[SOURCE_LOCALE]) {
      throw new Error(`locales/${SOURCE_LOCALE} is missing: English is the source language`);
    }
    const instance = createInstance();
    await instance.init({
      // A copy: i18next keeps this object as its store, and reloads rebuild it from the files.
      resources: structuredClone(files.resources),
      lng: SOURCE_LOCALE,
      fallbackLng: SOURCE_LOCALE,
      ns: Object.keys(files.resources[SOURCE_LOCALE]),
      defaultNS: 'common',
      interpolation: { escapeValue: false },
      returnNull: false,
      initAsync: false,
    });
    return new I18nService(instance, files);
  }

  /** Load admin-added languages and UI text; call again after an admin changes them. */
  async loadFromDatabase(repo: I18nRepository): Promise<void> {
    const [languages, messages] = await Promise.all([repo.enabledLanguages(), repo.uiMessages()]);
    // Start again from the files, so deleted rows and languages disappear too.
    for (const locale of Object.keys(this.i18next.store.data)) {
      for (const namespace of Object.keys(this.i18next.store.data[locale] ?? {})) {
        this.i18next.removeResourceBundle(locale, namespace);
      }
    }
    for (const [locale, namespaces] of Object.entries(this.files.resources)) {
      for (const [namespace, catalogue] of Object.entries(namespaces)) {
        this.i18next.addResourceBundle(locale, namespace, structuredClone(catalogue));
      }
    }
    this.dbLanguages = languages.map((language) => ({
      code: language.code,
      nativeName: language.nativeName,
      englishName: language.englishName,
      direction: language.direction === 'rtl' ? 'rtl' : 'ltr',
    }));
    for (const message of messages) {
      this.i18next.addResource(message.locale, message.namespace, message.key, message.value);
    }
  }

  /** Languages shipped in `locales/` (`_meta.json`). */
  shippedLanguages(): LanguageMeta[] {
    return this.fileLanguages;
  }

  /** Languages that can be chosen: English, the file languages, and enabled DB languages. */
  available(): string[] {
    const codes = new Set([SOURCE_LOCALE, ...this.fileLanguages.map((l) => l.code)]);
    for (const language of this.dbLanguages) codes.add(language.code);
    return [...codes];
  }

  /** Available languages with their names, for the language switcher (English first). */
  languages(): LanguageMeta[] {
    return this.available().map(
      (code) =>
        this.fileLanguages.find((l) => l.code === code) ??
        this.dbLanguages.find((l) => l.code === code) ?? {
          code,
          nativeName: code === SOURCE_LOCALE ? 'English' : code,
          englishName: code === SOURCE_LOCALE ? 'English' : code,
          direction: 'ltr',
        },
    );
  }

  /**
   * UI text of one namespace in one language: the file merged with admin-added text. Keys missing
   * here are not filled from English; the client falls back itself (i18next `fallbackLng`).
   */
  bundle(locale: string, namespace: I18nNamespace): Catalogue {
    return (this.i18next.getResourceBundle(locale, namespace) as Catalogue | undefined) ?? {};
  }

  /** Text direction for `<html dir>` (`rtl` for Arabic/Hebrew; default `ltr`). */
  direction(locale: string): 'ltr' | 'rtl' {
    return this.languages().find((l) => l.code === locale)?.direction ?? 'ltr';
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
