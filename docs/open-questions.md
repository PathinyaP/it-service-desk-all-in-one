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

(none)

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

### Q-003 — Approval email links: how the approver proves who they are
- Raised: 2026-12-08, milestone M7 (Approvals), by Claude Code
- Context: FR-APR-2 and docs/04 §3 ask for signed, single-use, expiring (7 days) approve/reject
  links that still require the intended approver, "login or magic link". A magic link would be a
  new way to sign in (auth method, docs/06), so it is the owner's call.
- Options:
  A) Normal sign-in: the link opens sign-in (password + MFA), then the approval page. No new auth
     path; one extra step for approvers.
  B) Magic link: the signed token itself signs the approver in for this one decision. Faster;
     anyone holding a forwarded email can approve, and it bypasses MFA unless we add it.
- Suggested default: A.
- Blocking: partly — chains, portal "My approvals" and the token/approve page continue; only the
  sign-in behaviour of the link waits. Emails themselves are sent from M10.
- Status: ANSWERED 2026-12-08 — option A (→ docs/adr/ADR-009-approval-link-sign-in.md)

### Q-004 — "Requester's manager" approval step when the requester has no manager
- Raised: 2026-12-08, milestone M7 (Approvals), by Claude Code
- Context: FR-APR-1 has an approval step "requester's manager" (`User.managerId`). Many imported
  users have no manager set. What happens is an approval control decision.
- Options:
  A) Block: the request waits in PENDING_APPROVAL and admins are told to set a manager or decide
     it manually. Safe; requests can get stuck.
  B) Skip the step and record the skip in the ticket history. Nothing gets stuck; a request can
     pass without that approval.
  C) Send to a fallback approver chosen in a setting (e.g. the IT manager).
- Suggested default: A (C is a small addition if preferred).
- Blocking: partly — the rest of M7 continues; only the no-manager case waits.
- Status: ANSWERED 2026-12-08 — option C; if no fallback approver is set, behave as A
  (→ docs/adr/ADR-010-no-manager-fallback-approver.md)

### Q-005 — Strict profile: must portal users use two-step sign-in?
- Raised: 2026-12-10, milestone M12 (Security profiles), by Claude Code
- Context: docs/06 §1 says two things for Strict: the password row has "MFA required for all", the
  MFA row has "required for all agents; optional for portal users".
- Options:
  A) Staff only (anyone with more than portal permissions); portal users may turn it on themselves.
  B) Everyone. Strongest; every employee needs an authenticator app to report a problem.
- Suggested default: A (built that way; "Everyone" can be chosen under Admin → Security rules).
- Blocking: no — B is one value in `SECURITY_PROFILE_VALUES`.
- Status: ANSWERED 2026-12-10 — option A (→ docs/adr/ADR-011-strict-mfa-staff-only.md)

### Q-006 — Identity check: where the "Identity check required" checkbox sits
- Raised: 2026-12-10, milestone M12 (Identity check), by Claude Code
- Context: the feature asks for a checkbox per **category**, pre-ticked on the seeded "Password reset"
  and "Access request". Those two are seeded **catalogue items**; both use the category
  "Account & Access", which also covers onboarding and offboarding.
- Options:
  A) Checkbox on the category. Seed two sub-categories "Password reset" and "Access request" under
     "Account & Access", ticked, and point the two catalogue items at them. Also covers tickets that
     arrive by phone or email, once they have the category.
  B) Checkbox on the catalogue item. No new categories; tickets from phone or email are never checked.
  C) Checkbox on the category, ticked on the whole "Account & Access". Simplest; onboarding and
     offboarding need the check too.
- In every option existing installs get no new seed data: an admin ticks the box by hand.
- Suggested default: A.
- Blocking: partly — only the "Identity check" task; the other M12 tasks continue.
- Status: ANSWERED 2026-12-11 — option A (→ docs/adr/ADR-012-identity-check-on-category.md)
