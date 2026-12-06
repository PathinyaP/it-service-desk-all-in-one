# ADR-005 — Bundled breached-password list

- Status: Accepted (2026-12-06, owner — answer to open question Q-001, option A)

## Context
docs/06-security.md asks to block passwords from a local top-100k breached list. Shipping a list
means redistributing a third-party dataset in an MIT repo, so the source and licence matter.
Options were a bundled permissive list (offline), the Have I Been Pwned k-anonymity API (online, a
new external data flow), or keeping only a short own list.

## Decision
Bundle the NCSC top-100k list as published in SecLists (MIT):
`Passwords/Common-Credentials/100k-most-used-passwords-NCSC.txt`, commit
`1a7bb9127eca9e6ff2fc0301c597fe6e16a0cb56`, 835,538 bytes, SHA-256
`C2E5696882C603B76BB67A47EE970897E5A76FC4C3F5547ABE3D0CA340C576E0`. Upstream: the UK National Cyber
Security Centre's top-100k list (2019), built from Have I Been Pwned's Pwned Passwords.

- Stored as `apps/server/assets/common-passwords.txt`: entries of 8+ characters only (shorter ones
  fail the length rule anyway), lower-cased, de-duplicated — 46,483 lines, about 450 KB. Rebuild
  with `node apps/server/scripts/password-list.ts <source file>`.
- Loaded once at start-up into a set; matches ignore case and give `too_common`. A short own list
  of long common variants stays as an addition.
- Sources and licence are listed in `apps/server/assets/README.md`.

## Consequences
- + Works offline; no new data flow; checked in microseconds.
- − About 450 KB more in the repo and image; the list is from 2019 (refresh by re-running the script).
- Later (optional, owner decision): the HIBP online check as an extra switch.
