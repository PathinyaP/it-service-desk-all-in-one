# sla

Business calendars, holidays, SLA policies and clocks (FR-SLA-1…4, docs/04-workflows.md §4).

- `time.ts`: pure business-time math (`addBusinessMinutes`, `businessMinutesBetween`) on Temporal.
- `calendars.ts`: calendars (working hours per weekday, time zone, one default) and holidays.
- `policies.ts`: policies in evaluation order; conditions (type, priority, category, service,
  location, VIP), targets per priority × metric, escalation actions; `matchPolicy` is pure.
- `clocks.ts`: `SlaEngine.sync` follows `ticket.*` events (start, stop on first response and
  resolution, pause in PENDING, resume, reopen, priority change per `sla.recalcOnPriorityChange`);
  `SlaEngine.check` is the `sla.check` job (every minute): warning, breach, then actions via
  `TicketService.escalate` (history `SLA_WARNING` / `SLA_BREACHED`, no actor) and domain events
  `sla.warning` / `sla.breached` for notifications (M10). `nextState` is pure.
- `priority.ts`: impact × urgency matrix.

Clocks: `dueAt = startedAt + targetMinutes + pausedMinutes` in business minutes. Time paused, or
resolved before a reopen, is added to `pausedMinutes`. A breach stays on record.
Not yet: NEXT_RESPONSE clocks, SLA start after approval (M7), notifications (M10).
