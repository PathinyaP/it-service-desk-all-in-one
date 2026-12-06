// Rebuilds apps/server/assets/common-passwords.txt from the NCSC top-100k list (ADR-005).
//   node apps/server/scripts/password-list.ts <path to 100k-most-used-passwords-NCSC.txt>
// Keeps passwords of 8+ characters (shorter ones fail the length rule anyway), lower-cased
// (the check compares lower-case), first occurrence only, in the source's order.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIN_LENGTH = 8;
const source = process.argv[2];
if (!source) {
  console.error('usage: node apps/server/scripts/password-list.ts <NCSC list file>');
  process.exit(1);
}

const seen = new Set<string>();
for (const line of readFileSync(source, 'utf8').split(/\r?\n/)) {
  const password = line.trim().toLowerCase();
  if (Array.from(password).length >= MIN_LENGTH) seen.add(password);
}

const target = fileURLToPath(new URL('../assets/common-passwords.txt', import.meta.url));
writeFileSync(target, [...seen].join('\n') + '\n', 'utf8');
console.log(`${String(seen.size)} passwords written to ${target}`);
