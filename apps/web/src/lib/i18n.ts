import { catalogueSchema, SOURCE_LOCALE } from '@itdesk/shared';
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';
import admin from '../../../../locales/en/admin.json';
import common from '../../../../locales/en/common.json';
import errors from '../../../../locales/en/errors.json';
import { apiGet } from './api.ts';

// UI text (docs/07-i18n.md). English is bundled, so the app works before (or without) the API;
// `loadUiText()` adds the chosen language and admin-added text from GET /api/v1/i18n/….
// Keys are full literals 'ns:key' so `pnpm i18n:check` can find them.

/** Namespaces the web app uses; add one here when its pages arrive (portal, agent, admin …). */
export const WEB_NAMESPACES = ['common', 'errors', 'admin'] as const;

export const i18n = createInstance();
void i18n.use(initReactI18next).init({
  resources: { [SOURCE_LOCALE]: { common, errors, admin } },
  lng: SOURCE_LOCALE,
  fallbackLng: SOURCE_LOCALE,
  ns: [...WEB_NAMESPACES],
  defaultNS: 'common',
  // React escapes text itself.
  interpolation: { escapeValue: false },
  initAsync: false,
});

/** Translate `ns:key`; `{{name}}` placeholders come from `values`. Missing keys fall back to English. */
export function t(key: string, values: Readonly<Record<string, string | number>> = {}): string {
  return i18n.t(key, values);
}

export type FetchCatalogue = (locale: string, namespace: string) => Promise<unknown>;

const fetchCatalogue: FetchCatalogue = (locale, namespace) =>
  apiGet(
    `/api/v1/i18n/${encodeURIComponent(locale)}/${encodeURIComponent(namespace)}`,
    catalogueSchema,
  );

/**
 * Load UI text for `locale` (plus English with any admin overrides) and switch to it. A namespace
 * that fails to load keeps the bundled English text, so a slow or broken API never blanks the UI.
 */
export async function loadUiText(locale: string, fetch: FetchCatalogue = fetchCatalogue) {
  const locales = locale === SOURCE_LOCALE ? [SOURCE_LOCALE] : [SOURCE_LOCALE, locale];
  await Promise.all(
    locales.flatMap((lng) =>
      WEB_NAMESPACES.map(async (namespace) => {
        try {
          const bundle = catalogueSchema.parse(await fetch(lng, namespace));
          i18n.addResourceBundle(lng, namespace, bundle, true, true);
        } catch {
          // keep what is bundled
        }
      }),
    ),
  );
  await i18n.changeLanguage(locale);
}
