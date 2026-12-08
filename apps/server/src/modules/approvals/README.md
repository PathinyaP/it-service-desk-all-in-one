# Module: approvals

Approval chains on catalogue items and the approvals they raise (FR-APR-1..3, docs/04 §3,
ADR-009, ADR-010).

- `repo.ts` — chains and their ordered steps (`ApprovalChain`, `ApprovalStep`), one `Approval` row
  per approver and step, and the ticket, manager and team look-ups the service needs.
- `service.ts` — `ApprovalService`: chain admin (audited as `servicedesk.approvalChain.*`),
  starting a chain on a request, decisions, my approvals and a ticket's approvals.
- `link.ts` — signed approve/reject link tokens (HMAC-SHA256 with a key derived from `APP_SECRET`).
- `routes.ts` — `/api/v1/approval-chains` (admin), `/api/v1/approvals` (mine),
  `/api/v1/approval-links/:token`, `/api/v1/tickets/:id/approvals`.

## Rules worth knowing
- A request for an item with an active chain goes to the `pending_approval` status (category
  PENDING, so SLA clocks wait) and step 1 opens. Steps run in order; a step is done when one
  approver (ANY) or every approver (ALL) approved. The last step moves the ticket to OPEN.
- One rejection rejects the request: other pending rows are cancelled and the ticket is cancelled.
  A rejection needs a comment. Cancelling or closing the ticket cancels its pending approvals.
- While approvals are pending, agents cannot change the status except to cancel
  (`approval_pending`).
- Approvers: a named active user; the requester's active manager, else the fallback approver
  setting (`approvals.fallbackApproverId`), else nobody; or the active members of a team except
  the requester. A step with nobody to ask leaves the request waiting with a `NO_APPROVER` event,
  for the desk to move by hand (ADR-010).
- Only the named approver can see or decide an approval; anyone else gets 404 (403 through a link). Deciding does not
  need the `approval.decide` permission, so managers without the Approver role can still decide.
- Email links (ADR-009): the token carries the approval id and an expiry
  (`approvals.linkExpiryDays`), never a session. The web page `/portal/approve/<token>` needs the
  usual sign-in, and the server checks that the signed-in user is the approver. Sending the
  emails is M10 (`ApprovalService.linkToken`).
- Chain edits apply to steps not yet opened (steps are found by their order).
