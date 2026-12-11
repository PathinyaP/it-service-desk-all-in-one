# Module: tickets

Incidents and service requests (FR-TKT-1…7, docs/04-workflows.md §1).

- `repo.ts` — tickets, statuses, history (`TicketEvent`), links, counters. Reads other modules'
  rows by id only (users, teams, categories, services, locations) to check references.
- `service.ts` — rules: row scopes, create, field changes, priority (matrix + override with
  reason), assignment, status moves, convert, merge, links, parent/child. Every change writes
  history in the same transaction and publishes `ticket.changed` (`ticket.created` on create).
- `lifecycle.ts` — pure: allowed status-category moves, timestamps, ticket numbers.
- `routes.ts` — `/api/v1/tickets…` and `/api/v1/ticket-statuses`.
- `statuses.ts` / `status-routes.ts` — status list admin (`settings.servicedesk.write`): every
  category keeps an active status, the default is an active NEW status, used statuses are not deleted.
- `comments.ts` / `comment-routes.ts` — the conversation: public replies, internal notes,
  @mentions, attachments; publishes `ticket.commented`. Registers download access for files of
  `Ticket` and `TicketComment`.

## Rules worth knowing
- Access: `ticket.read.*` to see a ticket (404 otherwise), `ticket.update.*` to work on it (403
  when visible but read-only). A ticket belongs to its requester, "on behalf of" user, assignee and
  team.
- Requesters create tickets for themselves only; agents can set requester, team, assignee, source.
- Assigning: take it yourself freely; others need `ticket.assign.all`, or `ticket.assign.team` for
  your own teams. The assignee must be in the ticket's team. NEW → OPEN on assignment.
- CLOSED and CANCELLED are final; only links and parent can still change.
- Number `<prefix>-<year>-<00042>`: prefix per type (setting `tickets.numberPrefixes`), year in the
  organisation time zone, counter `ticket:<TYPE>:<year>` taken in the create transaction.
  Converting the type keeps the number.
- Merge closes the duplicate (first active CLOSED status), sets `mergedIntoId`, adds a DUPLICATE
  link; merged tickets refuse further changes (`ticket_merged`).
- Descriptions are sanitised with `core/html.ts` before storing.
- Comments: public replies by the requester side or anyone who may work the ticket; internal notes
  need `ticket.internal.write` (read with `ticket.internal.read`). The desk's first public reply sets
  `firstRespondedAt` and moves NEW → OPEN; a requester reply moves PENDING → OPEN when
  `tickets.reopenOnRequesterReply` is on. Only the desk can @mention; mentioned users become watchers.
  Final and merged tickets take no replies.
- `feed.ts` / `feed-routes.ts` — `GET /api/v1/tickets/live` (SSE) for the agent workspace: only ids and
  kinds of tickets the listener may see (internal notes only to `ticket.internal.read`).
- `POST /api/v1/tickets/bulk` runs assign / status / priority per ticket through the normal rules and
  reports each result; assign without `teamId` keeps each ticket's team.
- Identity check (FR-TKT-12): while `security.identityCheck.enabled` is on and the category has
  `identityCheckRequired`, every move to RESOLVED needs `PUT …/identity` first (409
  `identity_check_required`). Cleared on reopen and when "on behalf of" changes; audited.
- `portal-routes.ts` — requester actions on own tickets: cancel (NEW/OPEN/PENDING), accept (RESOLVED →
  CLOSED), reopen within `tickets.reopenDays` with a reason (409 `reopen_expired`), CSAT once
  (`PUT …/survey`, 409 `survey_done`). Requester or on-behalf-of user only.
- `canned.ts` / `canned-routes.ts` — canned responses (`/api/v1/canned-responses`). Personal ones are
  seen and changed by their owner only (404 for others); shared ones (everyone, or one `teamId`)
  need `canned.manage` to create or change (403) and are seen by everyone or that team's members.
  `POST /:id/render` fills `{{requester.firstName}}`, `{{requester.name}}`, `{{ticket.number}}`,
  `{{ticket.title}}`, `{{agent.name}}` for a ticket the caller can read; values are HTML-escaped,
  unknown names are left as typed. Only shared changes are audited.
