# Workflow — design Project ↔ Claude Code ↔ GitHub

Three places, one source of truth (this GitHub repo).

| Place | Used for |
|---|---|
| **Claude chat Project "POC IT Service Desk System"** | Research, design, scope, big decisions, version planning, reviews, release notes, presentations |
| **Claude Code** (local folder `C:\Project\IT_Desk`) | Code, tests, small design fixes, commits, releases |
| **GitHub** `PathinyaP/it-service-desk-all-in-one` | Source of truth for code + `docs/`. The Project reads it from here |

## Version cycle
```mermaid
flowchart LR
  A[Project: research + design<br/>docs + HANDOFF] --> B[Claude Code: milestones<br/>build, test, commit, push]
  B -->|design question| Q[docs/open-questions.md] --> A
  B -->|version done: tag vX.Y.0| C[Project: review release<br/>plan next version]
  C --> A
```

## Claude Code decides alone (record in commit message or CHANGELOG)
- Implementation details inside the agreed design (file layout, helper functions, library sub-choices at patch/minor level).
- Small UI/UX tweaks that keep the documented flow.
- Adding fields/indexes that follow `docs/03-data-model.md` rules.
- Bug fixes, refactors, test additions.
- Updating `docs/` to match what was built (same commit).

## Go back to the design Project (stop and ask the owner)
- Adding, removing or moving a **feature between versions** (scope change).
- Changing the **stack**: framework, ORM/Prisma major version, database support, queue, auth method.
- Any **security** trade-off: lowering a control in `docs/06-security.md`, new external data flow, new secret type.
- New **external service or paid API** (LINE, WhatsApp, AI provider, cloud storage) or anything with running cost.
- Changes to the **data model** that break portability rules or need a data migration of existing installs.
- **Licence** questions or reusing code from another project.
- A milestone running more than **2× its estimate**, or a blocker with no safe default.
- Research needed (current API behaviour, pricing, standards, regulations e.g. PDPA, ISO 27001).
- Starting the **next version** (V2, V3 …) — design happens in the Project first.

## How to hand a question back
1. Add an entry to `docs/open-questions.md`.
2. Commit + push (so the Project can read it from GitHub).
3. Owner opens the Project and says: *"Check open questions in the repo"*.
4. The decision is written back as an ADR (`docs/adr/`) or doc change, then Claude Code continues.

## Session tips for Claude Code
- One milestone per session; clear the context between milestones.
- Start each session: *"Read CLAUDE.md, continue the build plan."*
- Use plan mode before each milestone; confirm package versions before installing.
- Never upgrade Prisma beyond 7.x (ADR-002).
