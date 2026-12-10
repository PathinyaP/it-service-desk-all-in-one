# Contributing to IT Desk

Thanks for helping! This project is built by humans and AI coding agents together.
Agents: read [`AGENTS.md`](AGENTS.md) first — the rules there apply to everyone.

## Setup
Prerequisites: Git, Node.js 26+, pnpm 12 (`npm install -g pnpm`). Docker only for SQL Server/PostgreSQL tests.

```bash
git clone https://github.com/PathinyaP/it-service-desk-all-in-one.git
cd it-service-desk-all-in-one
pnpm install
cp .env.example .env          # then set APP_SECRET
pnpm dev                      # server :8080 + web :5173 (hot reload)
```

Windows: if PowerShell blocks `pnpm.ps1` (execution policy), use `pnpm.cmd` / `npm.cmd`, or Git Bash.

## Before you push
```bash
pnpm lint && pnpm typecheck && pnpm test
pnpm format:check
```
A Husky pre-commit hook runs ESLint + Prettier on staged files.

Browser and accessibility tests (real server, fresh SQLite database in the temp folder):
```bash
pnpm --filter @itdesk/web exec playwright install chromium   # once, or set E2E_CHANNEL=msedge / chrome
pnpm build && pnpm e2e
```
New page: add its path to `apps/web/e2e/app/a11y.spec.ts`.

## Rules (short version — full list in AGENTS.md)
- TypeScript strict, ESM, named exports. Relative imports end in `.ts` (Node type stripping, ADR-001).
- Validate input with Zod schemas from `packages/shared`.
- Database access only through repositories in `packages/db`; keep the schema portable (no enums, arrays, nullable uniques, cascades).
- Every user-visible string is an i18n key in `locales/en`.
- Every route declares a permission; add allow + deny tests.
- Never log or return secrets.

## Commits and branches
- [Conventional Commits](https://www.conventionalcommits.org/): `feat(tickets): …`, `fix(sla): …`, `docs: …`.
- `main` = releases, `dev` = integration, feature branches per milestone/feature. PRs target `dev`.
- Update `CHANGELOG.md` and the docs in the same PR when behaviour changes.

## Design changes
Scope, stack, security trade-offs, new paid services, licence and data-model breaks are decided by the owner.
Open an issue or add an entry to [`docs/open-questions.md`](docs/open-questions.md) instead of deciding in a PR.

## Licence
By contributing you agree your work is released under the MIT licence. Do not copy code from GPL/AGPL projects.
