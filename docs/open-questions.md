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
- Status: OPEN

## Answered
_None yet._
