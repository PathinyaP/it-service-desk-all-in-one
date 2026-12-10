# modules/notify

Notifications (docs/04-workflows.md §6, FR-NTF-1/2/5, FR-ADM-7).

- **Flow** (`service.ts`): a domain event (`ticket.created`, `ticket.changed`, `ticket.commented`,
  `approval.requested`, `sla.warning|breached`) becomes a notification event (`NOTIFY_EVENTS` in
  `packages/shared`) → its active `NotificationRule`s → recipients → the user's profile switch
  (`UserPreference` `notify.<email|inApp>.<event>`) → template in the user's language → in-app row
  or email → one `DeliveryLog` row per recipient and channel. A `TEAMS` rule names a webhook
  (`TEAMS_CHANNEL`, module teams) instead of a person: one card per webhook in the organisation's
  language, without internal note text or signed approval links.
- **Recipients**: requester, assignee, team (all, or only while unassigned), team leads, watchers,
  @mentioned, approver, one named user, owner of a recurring cost. Never the actor. A user named by
  two rules gets one message per channel. Internal notes only reach people with
  `ticket.internal.read`.
- **Events**: `ticket.assigned` (assignment, or created with an assignee), `ticket.pending` /
  `ticket.resolved` (status category moved there), `ticket.commented` (public replies; the profile
  switch is `requesterReplied` or `agentReplied` by who wrote it), `ticket.mentioned` (any comment).
  Budget (docs/12): `approval.over_budget` replaces `approval.requested` for the extra budget step
  (`{{budget.line|estimate|available|over}}`, profile switch `approvalRequested`);
  `budget.renewal_due` goes to the cost's owner (`{{renewal.*}}`, always sent). A renewal without
  its ticket has no ticket placeholders and links to Agent → Recurring costs.
- **Automation**: `direct()` sends the `automation.notify` template for an automation rule's notify
  action (module automation) to one recipient type, without notification rules (`{{rule.name}}`).
  Notification rules cannot use that event.
- **Default rules** are seeded per event, only for an event that never had a rule (deleted rules
  count), so new events get theirs on existing installs (`packages/db/src/seed.ts`, per the docs
  table).
- **Templates** (`templates.ts`): admin row for event × channel × locale, else the built-in text in
  `locales/<lang>/email.json` under `notify.<event>.<channel>`, else English. `{{placeholders}}`
  (`NOTIFY_VARIABLES`); values are HTML-escaped in email bodies, which are sanitised on save and
  again after filling; subjects are one line. Email uses the shared layout (`EmailRenderer.wrap`).
- **Delivery**: in-app rows are written in the event handler and pushed to open bells over SSE
  (`GET /api/v1/notifications/live`). Email is rendered here and queued by module `mail`
  (`mail.send` job, delivery row `QUEUED` → `SENT`/`FAILED`); logged `SKIPPED` ("No email channel
  configured") when no outgoing channel is enabled. A ticket opened by email (`source` `EMAIL`)
  sends `ticket.created` to the requester although they are the actor (the "auto-reply").
- **API**: `/api/v1/notifications` (own inbox), `/api/v1/notification-rules`,
  `/api/v1/notification-templates` (+ `/preview`), `/api/v1/notification-deliveries`. Read with
  `settings.read`, change with `settings.templates.write`; changes are audited (`notify.*`).
- Not built: quiet hours and daily digest (S), CSAT link in `ticket.resolved`,
  delivery log retention (M12 retention job).
