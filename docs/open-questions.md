# Open questions (for the design Project)

Claude Code adds questions here when a decision belongs to the owner (see `docs/WORKFLOW.md`).
Close an item by linking the ADR/doc change that answered it.

## Template
```
### Q-001 — <short title>
- Raised: YYYY-MM-DD, milestone Mx, by Claude Code
- Context: what was being built, why it is blocked
- Options: A) … B) … (pros/cons, effort)
- Suggested default: …
- Blocking: yes/no (what continues meanwhile)
- Status: OPEN | ANSWERED (→ link)
```

## Open

_None._

## Answered

### Q-001 — Source for the "top-100k breached passwords" list
- Raised: 2026-12-06, milestone M2 (Auth), by Claude Code
- Context: docs/06-security.md asks for a breached-password check against a local top-100k list. Shipping
  such a list means redistributing a third-party dataset inside an MIT repo, so its licence matters
  (WORKFLOW.md: licence questions go to the owner). Meanwhile the server rejects a short own list of very
  common passwords plus passwords containing the user's email name or display name, and enforces the
  minimum length (12).
- Options:
  A) Bundle a permissively licensed list (e.g. SecLists, MIT) — about 1 MB in the repo/image, offline, simple.
  B) Have I Been Pwned "Pwned Passwords" k-anonymity API (online, free, sends a 5-char hash prefix) as an
     optional switch — a new external data flow (security decision).
  C) Keep the short own list in V1; add A or B later.
- Suggested default: A (offline fits the self-hosted goal); B could be an optional extra later.
- Blocking: no — auth is done; only the check behind `checkPassword()` changes.
- Status: ANSWERED 2026-12-06 — option A (→ docs/adr/ADR-005-breached-password-list.md)

### Q-002 — First-run setup wizard: setup code, and what the wizard covers
- Raised: 2026-12-06, milestone M3 (Setup wizard), by Claude Code
- Context: FR-ADM-1 asks for a first-run wizard that creates the admin account. An open "create the
  first admin" page lets whoever reaches a fresh install first take it over, so the wizard needs a
  secret only the installer can see. docs/06 forbids secrets in logs, so the code is written to
  `setup-code.txt` in the data folder (Docker: `docker compose exec app cat /data/files/setup-code.txt`)
  and the log only names the file. FR-ADM-1 also lists logo, email channel and sample data; those
  features do not exist yet (branding page, M10 email channel, demo data set), so the wizard lists them
  as next steps instead of empty steps.
- Options:
  A) Keep as built: setup code in a file (secure by default; one extra step for the installer).
  B) Also print the code in the log once (easier with `docker compose logs`; a secret in the log,
     against docs/06).
  C) No code: first visitor creates the admin (simplest; takeover risk on exposed installs).
  For the wizard scope: add the logo / email / sample-data steps to the wizard when those features land
  (suggested), or keep them only in the admin console.
- Suggested default: A, and add the missing steps to the wizard when their features land.
- Blocking: no — the wizard works; only the code delivery or extra steps would change.
- Status: ANSWERED 2026-12-06 — option A; wizard steps are added when their features land (→ docs/adr/ADR-006-setup-code.md)
