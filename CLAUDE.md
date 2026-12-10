# CLAUDE.md

1. Read and follow `AGENTS.md` (project rules for all AI agents).
2. Read `docs/WORKFLOW.md` — it says what you decide here and what must go back to the owner's design Project.
3. Open `docs/10-build-plan-v1.md` and continue with the first unchecked task.
4. After each milestone: run lint, typecheck, tests; tick the checklist; add a `CHANGELOG.md` entry; commit (Conventional Commits) and push.

## Escalate, don't improvise
If a task needs a decision listed under "Go back to the design Project" in `docs/WORKFLOW.md`:
- stop that task, write the question in `docs/open-questions.md` (format in that file),
- tell the owner: **"Design decision needed — please discuss in the 'POC IT Service Desk System' Project (Claude chat), then paste the answer here."**
- continue with other unblocked tasks.

## Token saving
Use the `test-runner` subagent for test runs (lint, typecheck, tests).
Compact instructions: keep the current task, changed files and failing tests; drop file dumps.

## Project wiki (docs/wiki/)
Markdown pages Claude keeps up to date; sources stay unchanged in their own folders.
- Ingest: when a design decision, open-question answer or new module lands, update the matching
  page in docs/wiki/ (one topic per page), add a link from docs/wiki/index.md, and add one line
  to docs/wiki/log.md: `YYYY-MM-DD ingest: <source> -> <pages>`.
- Query: answer project questions from docs/wiki/index.md and the linked pages first; read code
  only to fill gaps, then add what you learned back to the wiki.
- Lint: on request or once per milestone, check for contradictions with the code, stale pages,
  orphan pages and broken links; fix them or list them in docs/open-questions.md.
