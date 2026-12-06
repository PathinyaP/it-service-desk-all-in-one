// Builds prisma/providers/<provider>/schema.prisma from prisma/models/*.prisma.
//   node scripts/gen-schema.ts           write the three provider schemas
//   node scripts/gen-schema.ts --check   exit 1 if the committed schemas are out of date (CI)
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';
import { DB_PACKAGE_DIR, providerSchemaPath } from '../src/paths.ts';
import { composeSchema } from '../src/schema-tools/generate.ts';
import { PROVIDERS, readModelFiles } from './lib.ts';

const check = process.argv.includes('--check');
const files = readModelFiles();
let stale = 0;

for (const provider of PROVIDERS) {
  const path = providerSchemaPath(provider);
  const next = composeSchema(provider, files);
  const current = existsSync(path) ? readFileSync(path, 'utf8') : '';
  if (current === next) continue;
  if (check) {
    console.error(`${relative(DB_PACKAGE_DIR, path)} is out of date — run pnpm db:generate`);
    stale += 1;
    continue;
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, next);
  console.log(`wrote ${relative(DB_PACKAGE_DIR, path)}`);
}

if (stale > 0) process.exit(1);
