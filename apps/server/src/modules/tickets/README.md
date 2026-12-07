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
