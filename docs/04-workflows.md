# 04 — Workflows

## 1. Ticket lifecycle

```mermaid
stateDiagram-v2
  [*] --> NEW : created (portal / email / agent / API)
  NEW --> OPEN : assigned or agent replies
  NEW --> CANCELLED : requester cancels / spam
  OPEN --> PENDING : waiting on requester / vendor / approval
  PENDING --> OPEN : requester replies / vendor update / timer
  OPEN --> RESOLVED : agent resolves (resolution code + note required)
  RESOLVED --> OPEN : requester reopens within N days
  RESOLVED --> CLOSED : auto after N days or requester confirms
  CLOSED --> [*]
  CANCELLED --> [*]
```

Rules
- Admin creates named statuses (e.g. "Waiting for vendor", "In progress") mapped to one category. Behaviour (SLA pause, auto-close, reopen) depends on the **category**, not the name.
- `PENDING` pauses resolution SLA by default (setting per status).
- Reply by requester on a `PENDING` ticket → moves to `OPEN` automatically (setting).
- Reply on a `CLOSED` ticket → new ticket linked to old one (setting: or reopen).
- Resolving requires a resolution code + note (setting).
- Resolving a ticket whose category has "Identity check required" needs a verified identity first, while the rule is on ([06 §1](06-security.md#1-security-profiles), FR-TKT-12).

## 2. Incident flow (end-to-end)

```mermaid
sequenceDiagram
  actor U as End user
  participant P as Portal
  participant S as Server
  participant A as Agent
  U->>P: type "VPN not connecting"
  P->>S: GET /kb/suggest?q=...
  S-->>P: 3 KB articles
  U->>P: still broken → Submit incident
  P->>S: POST /tickets (INCIDENT, impact/urgency)
  S->>S: priority from matrix, automation rules (team), SLA clocks start
  S-->>U: email/in-app: "INC-2026-00042 received"
  S-->>A: SSE + notification to team queue
  A->>S: Assign to me (a), reply (r)
  S->>S: first-response clock stops
  A->>S: Set PENDING (wait user)
  U->>S: reply by email
  S->>S: comment added, status → OPEN, clock resumes
  A->>S: Resolve (code + note)
  S-->>U: "Resolved — reply to reopen" + CSAT link
  S->>S: auto-close after 3 business days
```

## 3. Service request with approval

```mermaid
flowchart TD
  A[User opens catalogue item<br/>e.g. 'New laptop'] --> B[Fills dynamic form]
  B --> C{Item has approval chain?}
  C -- no --> F[Ticket OPEN, routed to fulfilment team]
  C -- yes --> D[Ticket PENDING_APPROVAL<br/>status category PENDING]
  D --> E1[Step 1: requester's manager]
  E1 -- approve --> E2[Step 2: IT manager / budget owner]
  E1 -- reject --> R[Ticket CANCELLED + reason sent to user]
  E2 -- approve --> F
  E2 -- reject --> R
  F --> G[Optional: child tasks per team<br/>e.g. procurement, setup]
  G --> H[Resolved → CSAT]
```

- Approval links in email: `/approve/:token` — token signed (HMAC), single-use, expires (default 7 days), still requires the approver to be the intended user: normal sign-in with MFA, no magic link (ADR-009). Requester has no manager → fallback approver setting (ADR-010).
- Budget check (catalogue item setting off/warn/enforce): over-budget requests get an extra budget-owner step; see [12-it-budget §3.2](12-it-budget.md#32-budget-check-in-request-approvals).
- SLA for requests starts after final approval (setting).
- Child tasks (S): lightweight sub-tickets of type `SERVICE_REQUEST` with `parentId`; parent resolves when all children resolve (setting).

## 4. SLA calculation
- Each ticket gets one `SlaClock` per metric (first response, resolution, optional next response) from the first matching `SlaPolicy` (policies ordered; conditions on type, priority, category, service, VIP, location).
- Target in **business minutes** on the policy's `BusinessCalendar` (working hours per weekday, holidays, time zone).
- `dueAt` = add business minutes to `startedAt` skipping non-working time; recalculated on pause/resume and on priority change (setting: recalc or keep).
- Scheduler (every minute): find clocks with `stoppedAt IS NULL` and `dueAt` near/past → warn at X% (default 75%), breach at 100% → actions from policy (notify assignee/team lead, reassign, raise priority) + `TicketEvent`.
- Unit tests must cover: overnight, weekends, holidays, DST-free and DST zones, pause across days, priority change.

Default targets (editable):

| Priority | First response | Resolution |
|---|---|---|
| P1 | 30 min | 4 h |
| P2 | 1 h | 8 h |
| P3 | 4 h | 3 business days |
| P4 | 8 h | 5 business days |

## 5. Email-to-ticket

```mermaid
flowchart TD
  M[Mailbox poll job<br/>IMAP or Graph] --> X{Loop / bulk / auto-reply?<br/>Auto-Submitted, Precedence, own address}
  X -- yes --> Z[Ignore + log]
  X -- no --> T{"Matches existing ticket?<br/>1. In-Reply-To / References header<br/>2. ticket number tag in subject"}
  T -- yes --> C[Add PUBLIC comment<br/>strip quoted text + signature<br/>attachments saved]
  T -- no --> U{Sender known?}
  U -- yes --> N[New ticket, source EMAIL]
  U -- no --> P{Unknown-sender rule}
  P -- create user --> N
  P -- hold --> H[Inbound queue for agent review]
  P -- reject --> RJ[Polite bounce]
  N --> AR[Auto-reply with number<br/>Message-ID stored for threading]
```

- Outbound emails: `Message-ID` saved on the comment; subject contains `[#<number>]`; `Reply-To` = support mailbox.
- Size limits, allowed attachment types, and HTML sanitising apply.
- Multiple mailboxes can map to different teams/categories (e.g. `it@`, `sap-support@`).

## 6. Notifications

Event → rules → recipients → channel(s) by user preference → template (event × channel × locale) → job → delivery log.

| Event | Default recipients | Default channels |
|---|---|---|
| ticket.created | requester; team (if unassigned) | email, in-app |
| ticket.assigned | assignee | in-app, email |
| ticket.commented (public) | requester or assignee (the other side), watchers | email, in-app |
| ticket.commented (internal, @mention) | mentioned agents | in-app |
| ticket.status.pending | requester | email |
| ticket.resolved | requester | email (+ CSAT link) |
| approval.requested | approver | email (with approve/reject links) |
| approval.over_budget (extra budget step) | approver | email (with links and budget figures), in-app |
| budget.renewal_due | owner of the recurring cost | email, in-app |
| sla.warning / sla.breached | assignee, team lead | in-app, email, Teams |
| major_incident.declared | all subscribers / portal banner | email, Teams |

Quiet hours and daily digest for agents (S).

## 7. Automation rules (V1 simple engine)
- Trigger: `ticket.created`, `ticket.updated`, `comment.added`, `sla.warning`, `sla.breached`, `schedule` (cron).
- Conditions (AND/OR groups): field equals/contains/in, requester department, VIP, time of day, channel, keyword in title/body.
- Actions: set field (team, category, priority, tag, assignee), round-robin assign within team (S), add internal note, send notification/template, add watcher, webhook (S).
- Safety: max 10 actions per rule; no re-trigger loop (rule cannot fire on changes made by the same rule run); every run logged in `AutomationRun`.
- As built (M11): see `apps/server/src/modules/automation/README.md`. `ticket.updated` = any ticket change; extra conditions "hours since last change" (for schedules); notifications use the `automation.notify` template. Round-robin and webhook actions not built yet.

## 8. Major incident (S)
Agent flags ticket as major → portal banner (per language) → related incoming tickets can be linked as children with one click → when parent resolves, children get the same resolution note.
