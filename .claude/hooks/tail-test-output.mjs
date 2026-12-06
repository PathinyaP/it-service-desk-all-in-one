// PreToolUse hook (Bash): pipe `pnpm test` / `pnpm vitest` output through `tail -n 100`
// so long test logs do not fill the context. Keeps the test's exit code (pipefail).
// Prints nothing (no change) for any other command. Never approves or blocks a call.
import { readFileSync } from 'node:fs';

const input = JSON.parse(readFileSync(0, 'utf8'));
const command = input?.tool_input?.command;
const isTest = /\bpnpm\b[^|;&]*\b(test|vitest)\b/;
if (typeof command === 'string' && isTest.test(command) && !/\|\s*tail\b/.test(command)) {
  const updated = `set -o pipefail; { ${command}\n} 2>&1 | tail -n 100`;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        updatedInput: { ...input.tool_input, command: updated },
      },
    }),
  );
}
