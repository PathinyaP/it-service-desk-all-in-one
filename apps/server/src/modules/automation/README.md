# modules/automation

Automation rules (docs/04-workflows.md §7, FR-ADM-8): when a trigger fires and the conditions
match, up to 10 actions run on the ticket. Rules run in `sortOrder`; each later rule sees what
earlier ones changed.

- **Triggers** (`service.ts`): domain events `ticket.created`, `ticket.changed` (→ `ticket.updated`),
  `ticket.commented` (→ `comment.added`), `sla.warning`, `sla.breached`; and `schedule`: the
  `automation.schedule` job runs every minute, a rule fires when its five-field cron matches the
  minute in the organisation time zone (`general.timeZone`), once per minute, over up to 500 open
  tickets (longest untouched first). A minute missed while the server was down is not caught up.
- **Conditions** (`conditions.ts`, pure): groups combined by ALL/ANY, conditions in a group by the
  group's ALL/ANY; no groups = every ticket. Fields: type, priority, impact, urgency, status
  category, channel (`source`), team, category, service, assignee, requester department, requester
  VIP, text (title + description + the new comment, case-insensitive), hour of day, hours since the
  last change. `null` on a reference = not set.
- **Actions**: set team (clears the assignee), assign (member of the ticket's team; NEW → OPEN),
  set category, set priority, add tag, add watcher, internal note (system author), send
  notification (`automation.notify` template of module notify, one recipient type, in-app or
  email). Field changes go through `TicketService.automate()` as the system (no actor), with
  history. Closed, cancelled and merged tickets are left alone. A failing action is logged and the
  rest still run.
- **Loop guard**: the ids of the rules whose actions are running travel with the async call chain
  (`AsyncLocalStorage`; the event bus awaits handlers). A rule never fires on changes made inside
  its own run, also through other rules (A → B → A stops at A). When it would have matched, the
  run is logged SKIPPED.
- **Run log**: `AutomationRun` per fired rule and ticket: DONE, FAILED (some action failed) or
  SKIPPED, with one log line per action. Non-matching checks are not logged.
- **Storage**: no migration; the cron is kept in the `conditions` JSON next to the groups.
- **API**: `/api/v1/automation-rules` (read `settings.read`, change `settings.automation.write`,
  audited `automation.rule_*`), `/api/v1/automation-runs` (latest 200). Admin → Automation rules /
  Automation log. The form's team, user and department pickers use the normal list endpoints
  (the Admin role has their permissions).
- Not built: round-robin assignment and webhook actions (both "S" in docs/04 §7), changing the
  status by a rule, run log retention (M12 retention job).
