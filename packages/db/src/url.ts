import { isAbsolute, resolve } from 'node:path';
import type { DatabaseProvider } from '@itdesk/shared';

const SQLITE_PREFIX = 'file:';

/**
 * Relative SQLite paths resolve against `baseDir` (the workspace root), so the server, the
 * migrate command and the seed all use the same file whatever their working directory.
 */
export function resolveDatabaseUrl(
  provider: DatabaseProvider,
  url: string,
  baseDir: string,
): string {
  if (provider !== 'sqlite') return url;
  const path = sqliteFilePath(url);
  if (path === ':memory:') return url;
  const absolute = isAbsolute(path) ? path : resolve(baseDir, path);
  return `${SQLITE_PREFIX}${absolute.replaceAll('\\', '/')}`;
}

/** The file path part of a SQLite URL (`file:./data/x.db` → `./data/x.db`). */
export function sqliteFilePath(url: string): string {
  const withoutPrefix = url.startsWith(SQLITE_PREFIX) ? url.slice(SQLITE_PREFIX.length) : url;
  // Drop query parameters such as ?connection_limit=1.
  return withoutPrefix.split('?')[0] ?? withoutPrefix;
}

/** Check the URL scheme matches the provider, to catch a half-done `db:switch`. */
export function urlMatchesProvider(provider: DatabaseProvider, url: string): boolean {
  switch (provider) {
    case 'sqlite':
      return url.startsWith(SQLITE_PREFIX);
    case 'sqlserver':
      return url.startsWith('sqlserver://');
    case 'postgresql':
      return url.startsWith('postgresql://') || url.startsWith('postgres://');
  }
}
