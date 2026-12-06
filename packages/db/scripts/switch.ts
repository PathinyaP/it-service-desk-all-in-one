// pnpm db:switch <sqlite|sqlserver|postgresql>
// Sets DATABASE_PROVIDER in the root .env and regenerates schemas + clients. The DATABASE_URL must
// be edited by hand (it holds a password), so this script only warns when it does not match.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { databaseProviderSchema } from '@itdesk/shared';
import { findWorkspaceRoot } from '../src/paths.ts';
import { urlMatchesProvider } from '../src/url.ts';
import { fail } from './lib.ts';

const parsed = databaseProviderSchema.safeParse(process.argv[2]);
if (!parsed.success) fail('Usage: pnpm db:switch <sqlite|sqlserver|postgresql>');
const provider = parsed.data;

const envPath = join(findWorkspaceRoot(), '.env');
if (!existsSync(envPath)) fail('No .env found. Copy .env.example to .env first.');

const lines = readFileSync(envPath, 'utf8').split(/\r?\n/);
const isProviderLine = (line: string): boolean => /^\s*DATABASE_PROVIDER\s*=/.test(line);
const next = lines.map((line) => (isProviderLine(line) ? `DATABASE_PROVIDER=${provider}` : line));
if (!lines.some(isProviderLine)) next.unshift(`DATABASE_PROVIDER=${provider}`);
writeFileSync(envPath, next.join('\n'));
console.log(`.env: DATABASE_PROVIDER=${provider}`);

const urlLine = next.find((line) => /^\s*DATABASE_URL\s*=/.test(line));
const url = urlLine?.slice(urlLine.indexOf('=') + 1).trim() ?? '';
if (!urlMatchesProvider(provider, url)) {
  console.warn(
    `Warning: DATABASE_URL in .env does not look like a ${provider} URL — edit it (see .env.example).`,
  );
}

const generate = fileURLToPath(new URL('generate.ts', import.meta.url));
if (spawnSync(process.execPath, [generate], { stdio: 'inherit' }).status !== 0)
  fail('db:generate failed');
console.log('Next: pnpm db:migrate && pnpm db:seed');
