# modules/teams

Microsoft Teams, notify only (docs/08-channels.md). No bot, no app registration, no reply path.

- **Webhooks** (`service.ts`, `repo.ts`): `ChannelConfig` rows of kind `TEAMS_WORKFLOW`. The admin
  pastes the URL of a Teams Workflows flow ("Send webhook alerts to a channel" / "When a Teams
  webhook request is received"). The URL carries the flow's signature, so it is a secret:
  encrypted with box `teams-webhooks` bound to `teams-webhook:<id>`, never returned (the list shows
  the host only) and never written to the audit log. `https` only; an empty URL on update keeps
  the stored one. API `/api/v1/teams-webhooks` (+ `/:id/test`, posts at once): read
  `settings.read`, change `settings.channels.write`, audited `teams.webhook.*`.
- **Posting**: notification rules with channel `TEAMS` and recipient `TEAMS_CHANNEL` (the webhook
  id). Module notify renders the `TEAMS` template (title + plain text) in the organisation's
  language and builds the facts (ticket, priority, status, team, assignee, next SLA due); one card
  per webhook however many rules name it. `queue()` writes a `DeliveryLog` row (`TEAMS`,
  `teams:<name>`) and a `teams.post` job (5 attempts, the runner's back-off covers Teams' 4 posts
  per second limit). A deleted or turned-off webhook is logged SKIPPED (or FAILED once queued).
- **Card** (`card.ts`): `{ type: 'message', attachments: [Adaptive Card 1.4] }` with an
  `Action.OpenUrl` to the agent view. Texts are cut so the post stays under Teams' 28 KB limit.
  Teams renders basic Markdown in text fields; ticket text is posted as it is.
- **Privacy**: everyone in the channel sees the card, so internal note text and signed approval
  links are never put in it.
- **POST**: `fetch` with `redirect: 'error'` and a 15 s timeout; tests inject `teamsPost`.
- Not built: interactive approve in Teams (V3), per-team routing (one rule per webhook instead).
