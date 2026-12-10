---
name: verify-itdesk
description: Launch a disposable IT Desk instance (Fastify API + built React SPA, SQLite) and drive it the way a user does in the browser pane, with API readbacks as proof. Use to prove a change to the portal, agent workspace, admin console or API works in the real app, not just in tests.
---

# Verify IT Desk

IT Desk is one Node process (`apps/server`) that serves the API under `/api/v1` and the built SPA
(`apps/web/dist`). Users touch the SPA: the portal (`/portal`), agent workspace (`/agent`) and
admin console (`/admin`). This skill starts a private instance, signs in as an admin with MFA,
drives the UI with the built-in browser pane tools (`mcp__Claude_Browser__*`), and checks side
effects through the API.

Helper: `node .claude/skills/verify-itdesk/scripts/itdesk-verify.mjs <command>` from the repo root.
Below, `V` stands for that command. In Git Bash set `MSYS_NO_PATHCONV=1` before `V api ...`, or
use PowerShell; otherwise Git Bash rewrites `/api/...` into a Windows path (the helper refuses it).

Feature recipes: [features/README.md](features/README.md). Read it before driving.

## Launch

```
V launch --port 8090            # add --skip-build when apps/web/dist is already current
V bootstrap                     # first admin + MFA enrolment, via the real setup API
```

`launch` makes `.verify/<run-id>/` (gitignored), refuses a port that already answers, then runs
`pnpm build`, `pnpm db:migrate` and `pnpm db:seed` against a fresh SQLite file in that folder and
starts `node src/main.ts` detached with its own `APP_SECRET`, `FILE_STORAGE_PATH` and port. Your
`.env` is not used for these values (real env wins over `--env-file`). Ready means `/ready` is 200
and the first-run `setup-code.txt` exists; it prints `{"ready":true,"run":...,"url":...}`. Logs:
`.verify/<run-id>/{build,migrate,seed,server}.log`.

`bootstrap` reads the setup code, calls `POST /api/v1/setup/admin` as `admin@verify.test` with a
random password, then enrols TOTP. Values are stored in `.verify/<run-id>/state.json` (test-only).
The newest run is the default; pass `--run <run-id>` to any command to pick another.

## Doctor

`V doctor` (read-only) prints the pid and whether it is alive, `/health`, `/ready`,
`/api/v1/setup` and whether the admin can sign in. Exit 1 means do not drive this instance. Run it
first whenever anything looks off. `V runs` lists every run with RUNNING/stopped.

## Drive

Browser: `mcp__Claude_Browser__navigate` to `<url>/login`, then use `read_page` (filter
`interactive`), `find`, `form_input` and `computer` clicks by `ref`. Handles are accessible names
(see the feature files); never click by coordinates.

Sign in: `V creds` prints email and password. On `/login/mfa` enter `V totp`, which always returns
a code from a 30s step nobody has used yet (it may wait up to 30s): the server rejects a reused
step. Never type a code you computed some other way.

API (for setup data and readbacks only, never instead of the user path):
`V api GET /api/v1/tickets` or `V api POST /api/v1/... '<json>'`. It reuses the helper's own
session, adds the CSRF header, prints `{status, body}`, exits 2 on HTTP >= 400.

## Evidence

Write proof to `.verify/<run-id>/evidence/<feature-id>/`:

- `get_page_text` / `read_page` output after the action, saved as `.txt` (the pane returns images
  only to you, so text is the durable UI record; describe what a screenshot showed in `notes.md`).
- The API readback that proves the stored side effect, e.g. `V api GET /api/v1/tickets/<id> >
  .verify/<run-id>/evidence/report-problem/ticket.json`.
- `notes.md`: feature ID, entry point used, each action, observed result.

Proof standards: drive the real user path (forms, buttons), not the API, to cause the change; capture
the action and the resulting state; confirm side effects with an API readback; no mocks (the
Playwright smoke specs in `apps/web/e2e` mock the API and do not count). Mail and Teams are not
configured on a fresh instance, so outbound delivery cannot be proved here; say so.

## Cleanup

`V stop` kills only the pid this run started (with its child tree) and prints where the evidence
is. It never deletes `.verify/<run-id>/`. Delete old run folders by hand when no longer needed.
Run `stop` after every failed attempt too, then `V runs` to confirm nothing is left RUNNING.

## Helpers

`scripts/itdesk-verify.mjs` commands: `launch [--port N] [--skip-build]`, `bootstrap`, `doctor`,
`creds`, `totp`, `api <METHOD> <path> [json]`, `stop`, `runs`. All take `--run <run-id>`.
