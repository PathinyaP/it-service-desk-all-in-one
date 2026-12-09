# ADR-010 — Fallback approver when the requester has no manager

- Status: Accepted (2026-12-08, owner — answer to open question Q-004, option C)

## Context
FR-APR-1 has an approval step "requester's manager" (`User.managerId`). Many imported users have
no manager set. Blocking those requests would leave many tickets stuck on a fresh install;
skipping the step would let requests pass with no approval.

## Decision
- New admin setting: **fallback approver** (one user, e.g. the IT manager).
- If the requester has no manager, the "requester's manager" step goes to the fallback approver.
  The ticket history records "no manager set — sent to fallback approver".
- If the fallback approver is not set either (assumption, as proposed with option C): the
  request stays in PENDING_APPROVAL and admins are notified to set a manager or the fallback
  approver (option A behaviour).

Options not taken: always block (requests get stuck); skip the step (no approval recorded).

## Consequences
- + Every request still gets a human approval; nothing is silently skipped.
- − One more admin setting; the fallback approver may get a lot of requests until managers are
  imported. The setup wizard / admin console should point this out.
