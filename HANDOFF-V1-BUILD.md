# Handoff — start V1 build

1. Clone the repo into `C:\Project\IT_Desk`:
   `git clone https://github.com/PathinyaP/it-service-desk-all-in-one.git C:\Project\IT_Desk`
2. Open Claude Code in `C:\Project\IT_Desk` and paste the prompt below.

---

```
You are building V1 ("Core Desk") of "IT Desk", an open-source all-in-one IT service desk (repo: it-service-desk-all-in-one).
Design docs are in ./docs. Read ./CLAUDE.md, ./AGENTS.md and ./docs/WORKFLOW.md first.
Design-level questions go to docs/open-questions.md and back to the owner's design Project — do not decide them yourself.

Decisions already made (do not reopen without asking):
- TypeScript monorepo (pnpm): apps/server (Fastify 5), apps/web (React + Vite + TanStack + Tailwind + shadcn/ui), packages/db (Prisma), packages/shared (Zod), locales/.
- Node 24 LTS minimum. ESM.
- Prisma ORM pinned to 7.x (prisma@7, @prisma/client@7, adapters better-sqlite3 / mssql / pg). NOT Prisma 8.
- Default DB SQLite; SQL Server 2017+ and PostgreSQL 15+ must pass the same tests.
- Single process: API + static SPA + DB-backed job queue. No Redis.
- V1 channels: Email (SMTP, IMAP, Microsoft Graph), Teams Workflows webhook, in-app. LINE/WhatsApp are V2.
- V1 includes the IT audit & access-governance module (docs/11-it-audit.md).
- English only in V1, but every UI string is an i18n key and the admin can add languages later (docs/07-i18n.md). Licence MIT.
- Security: OWASP ASVS 5.0 L1 + selected L2 (docs/06-security.md).

Task now: milestone M0 then M1 from docs/10-build-plan-v1.md.
- Before writing code, list the exact package versions you will pin and ask me to confirm.
- After each milestone: run lint, typecheck, tests; tick the checklist; add CHANGELOG entry; commit with Conventional Commits.
- State clearly what you could not test.
```

---

## Open items for the owner
1. ~~Repo name~~ → `PathinyaP/it-service-desk-all-in-one` (public, MIT).
2. ~~Product name~~ → **IT Desk** (portal title configurable).
3. ~~Languages~~ → English only in V1; add-language feature built in.
4. Confirm effort is OK: ~38–42 build days for V1 with an AI agent (rough).
