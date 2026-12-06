// `pnpm i18n:check`: missing / unused / broken translation keys (docs/07-i18n.md §2).
// Exit 1 on errors; warnings (untranslated or unused keys) are printed but do not fail.
import { fileURLToPath } from 'node:url';
import { checkLocales } from './i18n-check-lib.ts';

const root = (path: string) => fileURLToPath(new URL(`../../../${path}`, import.meta.url));

const { errors, warnings } = checkLocales(root('locales'), [
  root('apps/server/src'),
  root('apps/web/src'),
  root('packages/shared/src'),
]);

for (const warning of warnings) console.warn(`warning: ${warning}`);
for (const error of errors) console.error(`error: ${error}`);
console.log(
  `i18n:check — ${String(errors.length)} error(s), ${String(warnings.length)} warning(s)`,
);
process.exitCode = errors.length > 0 ? 1 : 0;
