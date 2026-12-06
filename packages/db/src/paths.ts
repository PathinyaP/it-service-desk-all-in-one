import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { DatabaseProvider } from '@itdesk/shared';

/** packages/db */
export const DB_PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url));

/** Directory that holds pnpm-workspace.yaml (repo root, or /app in the Docker image). */
export function findWorkspaceRoot(start: string = DB_PACKAGE_DIR): string {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

export const MODELS_DIR = join(DB_PACKAGE_DIR, 'prisma', 'models');

export function providerSchemaPath(provider: DatabaseProvider): string {
  return join(DB_PACKAGE_DIR, 'prisma', 'providers', provider, 'schema.prisma');
}

export function migrationsDir(provider: DatabaseProvider): string {
  return join(DB_PACKAGE_DIR, 'prisma', 'migrations', provider);
}

/** Provider schema as of the latest migration; `migrate dev` diffs against it (no database needed). */
export function snapshotPath(provider: DatabaseProvider): string {
  return join(DB_PACKAGE_DIR, 'prisma', 'snapshots', `${provider}.prisma`);
}

export function generatedClientDir(provider: DatabaseProvider): string {
  return join(DB_PACKAGE_DIR, 'generated', provider);
}
