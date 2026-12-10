# Report a problem

A user describes a problem in the portal and gets an incident with a number, priority from impact x urgency, and running SLA timers.

## Sub-features

- `report-form` shows the form with summary, details, category, impact and urgency.
- `report-submit` creates an incident and opens its portal page.
- `report-priority` derives priority from `Who is affected?` and `How urgent is it?`.
- `report-cancel` leaves without creating anything.

## How to get to it (user POV)

- Portal navigation link `Report a problem` (`/portal/new`).
- Portal home `/portal`.

## Driving it with the browser pane

Preconditions:

- Signed in (see `sign-in.md`); note `V api GET /api/v1/tickets` `total` before you start.

- **Open the form.** Click link `Report a problem` in navigation `Portal`. Heading `Report a problem` shows.
- **Fill it.** `form_input` textbox `What is the problem?` with `Cannot print on floor 3`. Click textbox `Details` and `type` `The floor 3 printer shows offline since this morning.`. `form_input` the combobox after label `Category` to `Printing`, the one after `Who is affected?` to `MEDIUM`, the one after `How urgent is it?` to `HIGH`.
- **Submit.** Click button `Send`. The URL becomes `/portal/tickets/<id>`; the page shows `INC-<year>-<nnnnn>`, status `New`, the title and the details text, and `No messages yet.`.
- **Stored side effect.** `V api GET /api/v1/tickets/<id>`: `type` `INCIDENT`, `priority` `P2`, `impact` `MEDIUM`, `categoryId` is Printing, two `sla` entries (`FIRST_RESPONSE`, `RESOLUTION`) with `dueAt` set. `total` in the list went up by one.
- **Cancel.** Open the form again and click link `Cancel`. You are on `/portal`; `total` did not change.
- **Proof.** Save the ticket page text and the readback JSON in `evidence/report-problem/`.

## Gotchas

- The combobox accessible names are their current values (`Not sure`, `Low`), not their labels; pick them by order after the label or with `find`.
- Medium impact with High urgency gives P2 under the seeded matrix; a changed matrix in Admin changes the expected priority.
- Ticket numbers restart per instance, so `INC-2026-00001` is only the first ticket of a fresh run.
