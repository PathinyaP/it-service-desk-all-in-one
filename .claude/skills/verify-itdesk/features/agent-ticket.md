# Work a ticket

An agent finds a ticket in a queue, takes it, and replies to the requester; the reply appears in the conversation and the ticket opens.

## Sub-features

- `agent-queues` lists tickets in views `My open tickets`, `Unassigned`, `All open`, `Waiting`, `Resolved`, `All tickets`.
- `agent-open` opens a ticket in the side panel from its row.
- `agent-assign` assigns it with button `Assign to me (a)`.
- `agent-reply` sends a public reply from tab `Reply`.
- `agent-note` writes an internal note from tab `Internal note`.
- `agent-status` changes status and priority from the panel comboboxes.

## How to get to it (user POV)

- Header link `Agent workspace`, then a view link in the sidebar.
- Search box `Search tickets` (press `/`).

## Driving it with the browser pane

Preconditions:

- Signed in; one unassigned ticket exists (create it with `report-problem.md`).

- **Queue.** Click link `Unassigned`. `find` the ticket title; checkbox `Select INC-...` is on its row.
- **Open.** Click the title. The URL gains `&id=<ticket-id>`; the panel shows the number, `P2 – High`, comboboxes for status, priority, team and assignee, and tabs `Conversation`, `History`, `Reply`, `Internal note`.
- **Assign.** Click button `Assign to me (a)`. The ticket leaves the `Unassigned` list (`No tickets in this view.`).
- **Reply.** Click textbox `Message`, `type` the reply, click button `Send`. The text shows under `Conversation` with author `Verify Admin`; the header shows status `Open` and `Response: met`.
- **Stored side effect.** `V api GET /api/v1/tickets/<id>`: `assignee.displayName` `Verify Admin`, `status.key` `open`. `V api GET /api/v1/tickets/<id>/comments`: one entry, `visibility` `PUBLIC`, `bodyHtml` holds the reply.
- **Proof.** Save the panel text and both readbacks in `evidence/agent-ticket/`.

## Gotchas

- There is no `/agent/tickets/<id>` page (it shows `Page not found`); tickets open in the queue's side panel via `?id=`.
- The admin is also the requester of tickets it reported, so comments show `fromRequester: true`. To test requester/agent separation, create a second user in `Administration` > `Users` first.
- The first public reply flips `New` to `Open` and stops the first-response SLA; check the readback, not only the badge.
