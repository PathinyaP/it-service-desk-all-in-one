// pnpm db:generate — provider schemas + Prisma Client for all three providers.
// All three clients are generated so the factory can pick one at runtime (DATABASE_PROVIDER).
//   --if-missing   skip when every client already exists (fast path for typecheck/test)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generatedClientDir, providerSchemaPath } from '../src/paths.ts';
import { PROVIDERS, fail, runPrisma } from './lib.ts';

const ifMissing = process.argv.includes('--if-missing');
if (ifMissing && PROVIDERS.every((p) => existsSync(join(generatedClientDir(p), 'client.ts')))) {
  process.exit(0);
}

const genSchema = fileURLToPath(new URL('gen-schema.ts', import.meta.url));
const schemaRun = spawnSync(process.execPath, [genSchema], { stdio: 'inherit' });
if (schemaRun.status !== 0) fail('gen-schema failed');

for (const provider of PROVIDERS) {
  const { status } = runPrisma(['generate', '--schema', providerSchemaPath(provider)]);
  if (status !== 0) fail(`prisma generate failed for ${provider}`);
}
