# ADR-009 — Approval email links require normal sign-in

- Status: Accepted (2026-12-08, owner — answer to open question Q-003, option A)

## Context
FR-APR-2 and docs/04 §3 ask for approve/reject links in email that are signed (HMAC), single-use
and expire (default 7 days), and that still require the intended approver. A "magic link" (the
token itself signs the approver in) would add a new sign-in method (docs/06).

## Decision
- `/approve/:token` checks the token (signature, expiry, not used). If the visitor is not signed
  in, it sends them to the normal sign-in (password + MFA) and returns to the approval page after.
- The approval is accepted only if the signed-in user is the approver named in the token.
- No magic-link sign-in. The token never creates a session.

Option not taken: magic link (faster, but anyone holding a forwarded email could approve, and it
skips MFA).

## Consequences
- + No new auth path; MFA applies to approvals; forwarded emails cannot be used to approve.
- − One extra step for approvers who are not already signed in.
