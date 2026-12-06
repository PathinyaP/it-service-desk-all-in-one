import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Catalogue, LanguageMeta } from '@itdesk/shared';

/** `locales/` at the repository root (also copied into the Docker image). */
export const DEFAULT_LOCALES_PATH = fileURLToPath(
  new URL('../../../../../locales', import.meta.url),
);

export interface LocaleFiles {
  /** Languages listed in `_meta.json`. */
  languages: LanguageMeta[];
  /** `resources[locale][namespace]` for every `locales/<locale>/<namespace>.json`. */
  resources: Record<string, Record<string, Catalogue>>;
}

export class LocaleFileError extends Error {
  override readonly name = 'LocaleFileError';
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  } catch (error) {
    throw new LocaleFileError(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function isLanguageMeta(value: unknown): value is LanguageMeta {
  if (value === null || typeof value !== 'object') return false;
  const meta = value as Record<string, unknown>;
  return (
    typeof meta.code === 'string' &&
    /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(meta.code) &&
    typeof meta.nativeName === 'string' &&
    typeof meta.englishName === 'string' &&
    (meta.direction === 'ltr' || meta.direction === 'rtl')
  );
}

/** Read `_meta.json` and every language folder. Throws `LocaleFileError` on broken files. */
export function loadLocaleFiles(root: string): LocaleFiles {
  const metaPath = join(root, '_meta.json');
  if (!existsSync(metaPath)) throw new LocaleFileError(`${metaPath}: missing`);
  const meta = readJson(metaPath) as { languages?: unknown };
  if (!Array.isArray(meta.languages) || !meta.languages.every(isLanguageMeta)) {
    throw new LocaleFileError(
      `${metaPath}: "languages" must list { code, nativeName, englishName, direction }`,
    );
  }

  const resources: LocaleFiles['resources'] = {};
  for (const locale of readdirSync(root)) {
    const dir = join(root, locale);
    if (!statSync(dir).isDirectory()) continue;
    const namespaces: Record<string, Catalogue> = {};
    for (const file of readdirSync(dir)) {
      if (!file.endsWith('.json')) continue;
      const content = readJson(join(dir, file));
      if (content === null || typeof content !== 'object' || Array.isArray(content)) {
        throw new LocaleFileError(`${join(dir, file)}: must be a JSON object`);
      }
      namespaces[file.slice(0, -'.json'.length)] = content as Catalogue;
    }
    resources[locale] = namespaces;
  }
  return { languages: meta.languages, resources };
}
