# ADR-006 — First-run setup: setup code in a file, wizard grows with features

- Status: Accepted (2026-12-06, owner — answer to open question Q-002, option A)

## Context
FR-ADM-1 asks for a first-run wizard that creates the first administrator. An open "create the
first admin" page lets whoever reaches a fresh install first take it over (for example an install
exposed to the internet before the owner opens it). docs/06-security.md forbids secrets in logs.
FR-ADM-1 also lists logo, email channel and sample data, which did not exist when the wizard was
built (M3).

## Decision
- While no user exists, the server writes a one-time setup code to `setup-code.txt` in its data
  folder (`FILE_STORAGE_PATH`; Docker: `docker compose exec app cat /data/files/setup-code.txt`). The
  log names the file, never the code. A new code is made on every restart; the file is deleted
  once a user exists. Creating the first admin needs the code (403 `invalid_setup_code`).
- The wizard covers what exists. Logo, email channel and sample data are shown as next steps and
  become wizard steps when their features land.

Options not taken: also printing the code in the log once (easier, but a secret in the log); no
code at all (takeover risk).

## Consequences
- + A fresh install cannot be taken over without access to the server's files.
- − One extra step for the installer (read a file); install docs must show the command.
- Follow-ups: add a wizard step for the email channel (M10), the logo (with the branding page) and
  sample data (with the demo data set). Optional; each can be skipped.
