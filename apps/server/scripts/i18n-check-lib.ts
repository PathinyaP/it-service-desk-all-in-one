import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  AUTOMATION_ACTION_TYPES,
  AUTOMATION_FIELDS,
  AUTOMATION_OPERATORS,
  AUTOMATION_RUN_STATUSES,
  AUTOMATION_TRIGGERS,
  compareCatalogues,
  ERROR_CODES,
  flattenCatalogue,
  I18N_NAMESPACES,
  DELIVERY_STATUSES,
  NOTIFICATION_EVENTS,
  NOTIFY_CHANNELS,
  NOTIFY_EVENTS,
  NOTIFY_RECIPIENTS,
  PERMISSION_KEYS,
  PERMISSIONS,
  pluralBase,
  SOURCE_LOCALE,
  SOURCES,
  USER_IMPORT_ISSUES,
} from '@itdesk/shared';
import { loadLocaleFiles, LocaleFileError } from '../src/core/i18n/files.ts';

export interface CheckResult {
  /** Fail the build: broken files, keys used in code but not in English, wrong variables … */
  errors: string[];
  /** Report only: untranslated keys (they fall back to English), unused or stale keys. */
  warnings: string[];
}

/**
 * Keys the UI builds from code constants (e.g. `admin:permission.<key>`): each constant needs
 * its English text, and the group is never reported as unused.
 */
export interface CodeKeyGroup {
  prefix: string;
  keys: readonly string[];
}

export const CODE_KEY_GROUPS: readonly CodeKeyGroup[] = [
  { prefix: 'admin:permission.', keys: PERMISSION_KEYS },
  {
    prefix: 'admin:permissionModule.',
    keys: [...new Set(Object.values(PERMISSIONS).map((p) => p.module))],
  },
  { prefix: 'admin:import.issue.', keys: USER_IMPORT_ISSUES },
  { prefix: 'common:profile.notify.event.', keys: NOTIFICATION_EVENTS },
  // Built-in notification templates, read raw by modules/notify/templates.ts.
  {
    prefix: 'email:notify.',
    keys: NOTIFY_EVENTS.flatMap((event) =>
      NOTIFY_CHANNELS.flatMap((channel) => [
        `${event}.${channel}.subject`,
        `${event}.${channel}.body`,
      ]),
    ),
  },
  { prefix: 'admin:notify.event.', keys: NOTIFY_EVENTS },
  { prefix: 'admin:notify.recipient.', keys: NOTIFY_RECIPIENTS },
  { prefix: 'admin:notify.channel.', keys: NOTIFY_CHANNELS },
  { prefix: 'admin:notify.status.', keys: DELIVERY_STATUSES },
  { prefix: 'admin:automation.trigger.', keys: AUTOMATION_TRIGGERS },
  { prefix: 'admin:automation.field.', keys: AUTOMATION_FIELDS },
  { prefix: 'admin:automation.op.', keys: AUTOMATION_OPERATORS },
  { prefix: 'admin:automation.action.', keys: AUTOMATION_ACTION_TYPES },
  { prefix: 'admin:automation.status.', keys: AUTOMATION_RUN_STATUSES },
  { prefix: 'admin:automation.source.', keys: SOURCES },
];

const SOURCE_FILE = /\.(ts|tsx)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', 'generated', 'coverage', 'test-results']);
// A literal `'ns:key'` (any quote). Dynamic keys (`errors:${code}`) are not matched on purpose.
const KEY_LITERAL = new RegExp(`['"\`](${I18N_NAMESPACES.join('|')}):([A-Za-z0-9_.-]+)['"\`]`, 'g');

function sourceFiles(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) sourceFiles(path, out);
    else if (SOURCE_FILE.test(name) && !name.includes('.test.')) out.push(path);
  }
  return out;
}

/** `ns:key` literals in the source code, with the files that use them. */
export function usedKeys(sourceRoots: readonly string[]): Map<string, string[]> {
  const used = new Map<string, string[]>();
  for (const root of sourceRoots) {
    for (const file of sourceFiles(root)) {
      for (const match of readFileSync(file, 'utf8').matchAll(KEY_LITERAL)) {
        const key = `${match[1] ?? ''}:${match[2] ?? ''}`;
        used.set(key, [...(used.get(key) ?? []), file]);
      }
    }
  }
  return used;
}

/** The checks behind `pnpm i18n:check` (docs/07-i18n.md §2). */
export function checkLocales(
  localesRoot: string,
  sourceRoots: readonly string[],
  codeKeyGroups: readonly CodeKeyGroup[] = CODE_KEY_GROUPS,
): CheckResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  let files;
  try {
    files = loadLocaleFiles(localesRoot);
  } catch (error) {
    if (error instanceof LocaleFileError) return { errors: [error.message], warnings };
    throw error;
  }

  // Flatten every catalogue: locale → namespace → key → message.
  const flat: Record<string, Record<string, Record<string, string>>> = {};
  for (const [locale, namespaces] of Object.entries(files.resources)) {
    flat[locale] = {};
    for (const [namespace, catalogue] of Object.entries(namespaces)) {
      if (!(I18N_NAMESPACES as readonly string[]).includes(namespace)) {
        errors.push(
          `${locale}/${namespace}.json: unknown namespace (use one of ${I18N_NAMESPACES.join(', ')})`,
        );
      }
      const { messages, errors: shape } = flattenCatalogue(catalogue);
      for (const problem of shape) errors.push(`${locale}/${namespace}.json: ${problem}`);
      flat[locale][namespace] = messages;
    }
  }

  const source = flat[SOURCE_LOCALE];
  if (!source) return { errors: [...errors, `locales/${SOURCE_LOCALE} is missing`], warnings };

  const listed = new Set(files.languages.map((language) => language.code));
  if (!listed.has(SOURCE_LOCALE)) errors.push(`_meta.json: "${SOURCE_LOCALE}" must be listed`);
  for (const code of listed) {
    if (!flat[code]) errors.push(`_meta.json lists "${code}" but locales/${code}/ does not exist`);
  }
  for (const code of Object.keys(flat)) {
    if (!listed.has(code)) errors.push(`locales/${code}/ is not listed in _meta.json`);
  }

  // Error codes: errors.json must match ERROR_CODES exactly.
  const errorKeys = new Set(Object.keys(source.errors ?? {}));
  for (const code of ERROR_CODES) {
    if (!errorKeys.has(code))
      errors.push(`${SOURCE_LOCALE}/errors.json: missing error code "${code}"`);
  }
  for (const key of errorKeys) {
    if (!(ERROR_CODES as readonly string[]).includes(key)) {
      errors.push(`${SOURCE_LOCALE}/errors.json: "${key}" is not an error code (ERROR_CODES)`);
    }
  }

  // Keys built from code constants must exist in English.
  for (const { prefix, keys } of codeKeyGroups) {
    const [namespace = '', keyPrefix = ''] = prefix.split(':');
    const messages = source[namespace] ?? {};
    for (const key of keys) {
      if (messages[keyPrefix + key] === undefined) {
        errors.push(`${SOURCE_LOCALE}/${namespace}.json: missing "${keyPrefix}${key}"`);
      }
    }
  }

  // Keys used in code must exist in English.
  const sourceBases = new Set<string>();
  for (const [namespace, messages] of Object.entries(source)) {
    for (const key of Object.keys(messages)) sourceBases.add(`${namespace}:${pluralBase(key)}`);
  }
  const used = usedKeys(sourceRoots);
  for (const [key, where] of used) {
    if (!sourceBases.has(key)) {
      errors.push(`"${key}" is used in ${where[0] ?? '?'} but missing in locales/${SOURCE_LOCALE}`);
    }
  }
  const usedBases = new Set([...used.keys()]);
  const unused = [...sourceBases]
    .filter(
      (key) =>
        !key.startsWith('errors:') &&
        !codeKeyGroups.some((group) => key.startsWith(group.prefix)) &&
        !usedBases.has(key),
    )
    .sort();
  if (unused.length > 0)
    warnings.push(`${SOURCE_LOCALE}: ${String(unused.length)} unused key(s): ${unused.join(', ')}`);

  // Other languages against English.
  for (const [locale, namespaces] of Object.entries(flat)) {
    if (locale === SOURCE_LOCALE) continue;
    for (const namespace of Object.keys(namespaces)) {
      if (!source[namespace])
        warnings.push(`${locale}/${namespace}.json: no English file, ignored`);
    }
    for (const [namespace, messages] of Object.entries(source)) {
      const diff = compareCatalogues(messages, namespaces[namespace] ?? {});
      if (diff.missing.length > 0) {
        warnings.push(
          `${locale}/${namespace}: ${String(diff.missing.length)} untranslated: ${diff.missing.join(', ')}`,
        );
      }
      if (diff.extra.length > 0) {
        warnings.push(
          `${locale}/${namespace}: ${String(diff.extra.length)} not in English: ${diff.extra.join(', ')}`,
        );
      }
      for (const key of diff.placeholderMismatch) {
        errors.push(`${locale}/${namespace}: "${key}" uses different {{variables}} than English`);
      }
    }
  }
  return { errors, warnings };
}
