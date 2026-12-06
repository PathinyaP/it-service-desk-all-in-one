// pnpm db:lint — fail on non-portable modelling (enum, arrays, nullable @unique, cascades, Json …).
import { lintModels } from '../src/schema-tools/lint.ts';
import { readModelFiles } from './lib.ts';

const issues = lintModels(readModelFiles());
for (const issue of issues) {
  console.error(
    `prisma/models/${issue.file}:${String(issue.line)}  [${issue.rule}]  ${issue.message}`,
  );
}
if (issues.length > 0) {
  console.error(`\n${String(issues.length)} portability problem(s). See packages/db/README.md.`);
  process.exit(1);
}
console.log('db:lint — models follow the portable rules.');
