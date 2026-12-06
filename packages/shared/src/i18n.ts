/**
 * Pure helpers for translation catalogues (docs/07-i18n.md), shared by the server, the web app and
 * `pnpm i18n:check`. A catalogue is one namespace file: nested objects of strings.
 */
import { z } from 'zod';

export const SOURCE_LOCALE = 'en';

/** Namespaces in `locales/<lang>/`; the server uses `common`, `email` and `errors`. */
export const I18N_NAMESPACES = [
  'common',
  'portal',
  'agent',
  'admin',
  'email',
  'errors',
  'validation',
] as const;
export type I18nNamespace = (typeof I18N_NAMESPACES)[number];

export interface LanguageMeta {
  code: string;
  nativeName: string;
  englishName: string;
  direction: 'ltr' | 'rtl';
}

export const languageMetaSchema = z.object({
  code: z.string(),
  nativeName: z.string(),
  englishName: z.string(),
  direction: z.enum(['ltr', 'rtl']),
});

/** `GET /api/v1/i18n/languages`: languages users may pick, and the organisation default. */
export const languageListSchema = z.object({
  languages: z.array(languageMetaSchema),
  defaultLocale: z.string(),
});
export type LanguageList = z.infer<typeof languageListSchema>;

/** One namespace of UI text (nested objects of strings), as `GET /api/v1/i18n/{locale}/{namespace}` returns it. */
export const catalogueSchema = z.record(z.string(), z.unknown());

export type Catalogue = { readonly [key: string]: string | Catalogue };

/** `{ a: { b: 'x' } }` → `{ 'a.b': 'x' }`. Non-string leaves are reported as errors by the check. */
export function flattenCatalogue(
  catalogue: unknown,
  prefix = '',
  out: Record<string, string> = {},
  errors: string[] = [],
): { messages: Record<string, string>; errors: string[] } {
  if (catalogue === null || typeof catalogue !== 'object' || Array.isArray(catalogue)) {
    errors.push(`${prefix || '(root)'}: expected an object`);
    return { messages: out, errors };
  }
  for (const [key, value] of Object.entries(catalogue)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      flattenCatalogue(value, path, out, errors);
    } else errors.push(`${path}: expected a string or an object`);
  }
  return { messages: out, errors };
}

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;

/** `ticketCount_other` → `ticketCount` (i18next plural forms differ per language). */
export function pluralBase(key: string): string {
  return key.replace(PLURAL_SUFFIX, '');
}

/** `{{name}}` / `{{ count }}` / `{{- url}}` / `$t(key)` references, sorted, unique. */
export function placeholdersOf(message: string): string[] {
  const found = new Set<string>();
  for (const match of message.matchAll(/\{\{-?\s*([\w.]+)\s*(?:,[^}]*)?\}\}/g)) {
    if (match[1]) found.add(match[1]);
  }
  for (const match of message.matchAll(/\$t\(([^),]+)/g)) {
    if (match[1]) found.add(`$t(${match[1].trim()})`);
  }
  return [...found].sort();
}

export interface CatalogueDiff {
  /** In the source, not translated (falls back to English at run time). */
  missing: string[];
  /** In the translation, not in the source (stale). */
  extra: string[];
  /** Translated, but uses different variables than the source. */
  placeholderMismatch: string[];
}

/** Compare a translation with the source, by plural base so `_few`/`_many` forms are allowed. */
export function compareCatalogues(
  source: Readonly<Record<string, string>>,
  target: Readonly<Record<string, string>>,
): CatalogueDiff {
  const sourceBases = new Map<string, string>();
  for (const [key, value] of Object.entries(source)) {
    if (!sourceBases.has(pluralBase(key)) || !PLURAL_SUFFIX.test(key)) {
      sourceBases.set(pluralBase(key), value);
    }
  }
  const targetBases = new Set(Object.keys(target).map(pluralBase));
  const missing = [...sourceBases.keys()].filter((base) => !targetBases.has(base)).sort();
  const extra = Object.keys(target)
    .filter((key) => !sourceBases.has(pluralBase(key)))
    .sort();
  const placeholderMismatch = Object.entries(target)
    .filter(([key, value]) => {
      const original = sourceBases.get(pluralBase(key));
      if (original === undefined) return false;
      const expected = placeholdersOf(original).filter((name) => name !== 'count');
      const actual = placeholdersOf(value).filter((name) => name !== 'count');
      return expected.join() !== actual.join();
    })
    .map(([key]) => key)
    .sort();
  return { missing, extra, placeholderMismatch };
}

/** `th-TH,th;q=0.9,en;q=0.5` → `['th-TH', 'th', 'en']` (by quality, `*` and q=0 dropped). */
export function parseAcceptLanguage(header: string | undefined | null): string[] {
  if (!header) return [];
  return header
    .split(',')
    .slice(0, 20)
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      const quality = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter(({ tag, quality }) => tag !== '' && tag !== '*' && quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map(({ tag }) => tag);
}

/**
 * First candidate that is available: exact match (case-insensitive), then its base language
 * (`th-TH` → `th`). `undefined` when none matches; the caller falls back to the default.
 */
export function matchLocale(
  candidates: readonly (string | null | undefined)[],
  available: readonly string[],
): string | undefined {
  const byLower = new Map(available.map((code) => [code.toLowerCase(), code]));
  for (const candidate of candidates) {
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    const exact = byLower.get(lower);
    if (exact) return exact;
    const base = byLower.get(lower.split('-')[0] ?? '');
    if (base) return base;
  }
  return undefined;
}
