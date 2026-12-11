# 01 — Requirements (V1 "Core Desk")

IDs: `FR-<area>-<n>` functional, `NFR-<n>` non-functional. **M** = must for V1, **S** = should (drop if late).

## 1. Target organisation
- 20–500 staff, 1–15 IT agents, one or more offices/locations.
- Mixed users: office staff, managers, executives (want few clicks), IT agents, one or two admins.
- Languages in daily use may differ per user (e.g. Thai staff, Japanese expats, English). V1 ships English; other languages are added by the admin later.

## 2. Roles (default; admin can add roles and change permissions)

| Role | Workspace | Can do |
|---|---|---|
| **End user (Requester)** | Portal | Submit/track own tickets, reply, approve if approver, read KB, rate service, see own assets |
| **Approver** | Portal (+ email/chat link) | Approve/reject requests assigned to them (managers, budget owners) |
| **Agent (Technician)** | Agent workspace | Work tickets of their teams, internal notes, KB drafts, assets read/update |
| **Team lead** | Agent workspace | Agent + assign within team, reports for team, approve KB |
| **Admin** | Admin console | All settings, users, roles, channels, SLA, catalogue, data export |
| **Auditor (read-only)** | Agent workspace | Read everything, no change (S) |

Permissions are fine-grained strings (`ticket.read.team`, `ticket.assign`, `settings.sla.write` …) grouped into roles.

## 3. Functional requirements

### 3.1 Tickets (Incident + Service Request) — M
- FR-TKT-1 Ticket types: `INCIDENT`, `SERVICE_REQUEST`. (`PROBLEM`, `CHANGE` reserved for V3; schema ready.)
- FR-TKT-2 Fields: number (configurable prefix e.g. `INC-2026-00042`), title, description (rich text, safe HTML), requester, "on behalf of", type, category (3 levels), service, impact, urgency, priority (auto from matrix, agent can override with reason), status, team, assignee, location, linked assets, tags, source channel, due dates (SLA), custom fields.
- FR-TKT-3 Configurable status list mapped to fixed status *categories*: `NEW`, `OPEN`, `PENDING` (pauses SLA), `RESOLVED`, `CLOSED`, `CANCELLED`.
- FR-TKT-4 Conversation: public replies, internal notes (agents only), @mentions, attachments (size/type limits from settings), inline images.
- FR-TKT-5 Actions: assign / reassign, change team, merge duplicates, link related tickets (parent/child, related), split from a comment (S), convert incident ↔ request.
- FR-TKT-6 Auto-close resolved tickets after N days (setting); requester can reopen within N days.
- FR-TKT-7 Full history (who changed what, when) on every ticket.
- FR-TKT-8 Canned responses with placeholders (`{{requester.firstName}}`, `{{ticket.number}}`), personal and shared.
- FR-TKT-9 Time logging per agent per ticket (S).
- FR-TKT-10 Bulk actions on lists (assign, status, close, tag).
- FR-TKT-11 Major incident flag: banner on portal + notify subscribers (S).
- FR-TKT-12 Identity check: global on/off under Admin → Security rules (off in Standard, on in Strict) and "Identity check required" per category (pre-ticked on the seeded sub-categories "Password reset" and "Access request" under "Account & Access", which the matching catalogue items use — ADR-012). When on, agents see a banner and must tick "Identity verified" and pick a method (admin-editable list: Callback, Teams/video, In person, Manager approval) before Resolve. The verification is audit-logged.

### 3.2 Self-service portal — M
- FR-PRT-1 Home: search box (KB + catalogue), "Report a problem", "Request something", my open tickets, announcements.
- FR-PRT-2 KB suggestion while typing a ticket title (deflection); track "this solved my issue".
- FR-PRT-3 Service catalogue: services → items; each item has a dynamic form (form builder in admin), optional approval chain, fulfilment team, SLA.
- FR-PRT-4 My tickets: list, filter, detail, reply, add files, cancel, reopen, rate (CSAT 1–5 + comment).
- FR-PRT-5 My approvals: approve/reject with comment.
- FR-PRT-6 My assets (read-only list of assets assigned to me).
- FR-PRT-7 Language switch (shown only when more than one language is enabled), remembered per user; date/time in user's time zone.
- FR-PRT-8 Works on phone screens (responsive), installable as PWA (S).

### 3.3 Agent workspace — M
- FR-AGT-1 Views (queues): "My open", "Unassigned in my teams", "Breaching soon", "All open", plus saved custom views (filter + columns + sort), shared or personal.
- FR-AGT-2 Split view: list on left, ticket detail on right; keyboard shortcuts (`j/k` move, `r` reply, `n` note, `a` assign to me, `/` search).
- FR-AGT-3 Global search (ticket number, title, requester, asset tag, KB).
- FR-AGT-4 Requester side panel: contact, department, location, recent tickets, assigned assets.
- FR-AGT-5 Collision notice when two agents open the same ticket (S).
- FR-AGT-6 Real-time list updates (Server-Sent Events).

### 3.4 Knowledge base — M
- FR-KB-1 Articles with categories, tags, audience (`PUBLIC` portal / `INTERNAL` agents), status (`DRAFT`, `REVIEW`, `PUBLISHED`, `ARCHIVED`), version history.
- FR-KB-2 One article can have translations (per language), fallback to default language.
- FR-KB-3 Create KB draft from a resolved ticket.
- FR-KB-4 Helpful yes/no + view count; review-by date reminder (S).

### 3.5 SLA — M
- FR-SLA-1 Business hours calendars (per location), holidays list (import Thai public holidays as default data), time zone.
- FR-SLA-2 SLA policies with conditions (type, priority, category, requester VIP, service) and targets: first response, resolution. Optional: next response.
- FR-SLA-3 Pause in `PENDING`, resume on reply. Escalations: at X% elapsed and at breach → notify / reassign / raise priority.
- FR-SLA-4 SLA clocks visible on list and detail (colour + time left).

### 3.6 Assets (basic) — M
- FR-AST-1 Asset types (Laptop, Desktop, Monitor, Phone, Printer, Network, Software licence, Other) with custom fields per type.
- FR-AST-2 Fields: asset tag, name, type, model, manufacturer, serial, status (`IN_STOCK`, `IN_USE`, `REPAIR`, `RETIRED`, `LOST`), assigned user, location, purchase date, vendor, cost, warranty end, notes.
- FR-AST-3 Link assets to tickets; asset page shows ticket history.
- FR-AST-4 CSV import/export with column mapping and dry-run.
- FR-AST-5 Warranty-expiry list (S).
- Agent auto-discovery is V2.

### 3.7 Approvals — M
- FR-APR-1 Approval steps on catalogue items: specific user, requester's manager, group (any one / all).
- FR-APR-2 Approve/reject from portal, from email link (signed, single-use, expires), later from LINE/Teams.
- FR-APR-3 Request waits in `PENDING_APPROVAL` sub-status; SLA starts after approval (setting).

### 3.8 Notifications & channels (V1 set) — M
- FR-NTF-1 In-app notifications (bell) for agents and users.
- FR-NTF-2 Email out: SMTP or Microsoft Graph. Templates per event and per language, editable in admin with preview.
- FR-NTF-3 Email in: IMAP or Microsoft Graph mailbox polling; new mail → new ticket; reply → comment (match by ticket number in subject and `In-Reply-To`/`References` headers); strip quoted text and signatures; attachments kept; unknown sender rule (create user / reject / hold).
- FR-NTF-4 Microsoft Teams channel post via Workflows webhook (Adaptive Card) for new/high-priority tickets and breaches.
- FR-NTF-5 User notification preferences (which events, which channel).
- FR-NTF-6 Channel framework ready for LINE/WhatsApp (V2) — same interface.

### 3.9 Reporting — M
- FR-RPT-1 Dashboard: open by status/priority/team, created vs resolved (30 days), SLA compliance %, ageing, CSAT average, top categories.
- FR-RPT-2 Agent and team performance table (tickets resolved, avg first response, avg resolution).
- FR-RPT-3 Export any list to CSV/XLSX.
- FR-RPT-4 Read-only reporting views in DB documented for Power BI (S).

### 3.10 Administration & settings — M
- FR-ADM-1 First-run setup wizard: org name, logo, default language, time zone, admin account, email channel (skip allowed), sample data yes/no.
- FR-ADM-2 Users: create, import CSV, deactivate, reset password, unlock; departments, locations, teams (with members and team lead).
- FR-ADM-3 Roles & permissions matrix.
- FR-ADM-4 Lists: categories, services, catalogue items + form builder, statuses, priorities + impact/urgency matrix, tags, custom fields, ticket number format.
- FR-ADM-5 SLA, business hours, holidays.
- FR-ADM-6 Channels: email in/out, Teams; test buttons ("send test", "check mailbox").
- FR-ADM-7 Templates: notification templates, canned responses.
- FR-ADM-8 Automation rules (simple): *when* event + *if* conditions → *then* actions (assign team, set field, notify, add tag). Rules run in order; each run logged.
- FR-ADM-9 Branding: logo, colours (primary/accent), portal welcome text per language.
- FR-ADM-10 Security settings: password policy, session timeout, MFA required for roles, login lockout, allowed upload types, IP allow list for admin (S).
- FR-ADM-11 Data: retention rules (close + anonymise after N years), export all (JSON zip), audit log viewer, backup now (SQLite) / instructions (SQL Server, PostgreSQL).
- FR-ADM-12 Languages: add a language (upload language-pack ZIP or create from English and translate in the UI), enable/disable, set default, missing-translation report, export/import JSON for translators.
- FR-ADM-13 System info: version, DB type, job queue health, mailbox last poll, disk use.
- FR-ADM-14 API tokens (scoped) and outbound webhooks (S).

### 3.11 IT audit & access governance — M (details in [11-it-audit](11-it-audit.md))
- FR-AUD-1 System register: systems/applications with business owner, technical owner, criticality, auth method, review frequency.
- FR-AUD-2 Access register: user/account × system × role, account type (personal/shared/service/vendor), privileged flag, owner for non-personal accounts, temporary access expiry.
- FR-AUD-3 Every grant/revoke links to its request or offboarding ticket (approval evidence); missing evidence is reported.
- FR-AUD-4 Leaver check: offboarding ticket lists all active grants + assigned assets; cannot close while any remain (setting: warn/block).
- FR-AUD-5 CSV/XLSX import of current access per system with mapping and dry run.
- FR-AUD-6 Reports: access matrix, user access profile, privileged accounts, shared/service/vendor accounts, grants without approval, leaver removal timeliness, audit-log extract.
- FR-AUD-7 Auditor (read-only) role, optionally time-limited.
- FR-AUD-8 (S) Access review campaigns: reviewers decide keep/remove/modify; removals create tickets; evidence pack PDF + XLSX.

### 3.12 Authentication — M
- FR-AUTH-1 Local accounts (email or username + password).
- FR-AUTH-2 TOTP MFA (authenticator apps), recovery codes.
- FR-AUTH-3 Password reset by email link.
- FR-AUTH-4 OIDC SSO (Microsoft Entra ID, Google) — **V2**, design hooks in V1.
- FR-AUTH-5 Magic-link login for portal users (S) — useful for staff without passwords.

### 3.13 IT budget & expense control — M (details in [12-it-budget](12-it-budget.md))
- FR-BUD-1 Fiscal year start month (default April) and base currency (default THB) as settings; cost categories with CAPEX/OPEX.
- FR-BUD-2 Budget plan per FY × category × cost centre, monthly phasing, versions (original kept), approval and lock, transfers between lines with approval, copy from last FY, CSV/XLSX import.
- FR-BUD-3 Expense register: vendor, invoice/PO no., net/VAT/WHT, currency + manual FX rate, link to budget line, ticket, asset, recurring cost; attachments; void (no delete); CSV/XLSX import with dry run.
- FR-BUD-4 Budget check on catalogue items (off/warn/enforce): estimated cost vs available budget; over-budget adds an approval step; approval stores a budget snapshot; approved requests create commitments released by expenses.
- FR-BUD-5 Recurring costs (subscriptions, maintenance, telecom) with frequency, renewal date, notice days, renewal alerts, optional draft expense per period.
- FR-BUD-6 Reports: budget vs actual vs committed, variance, forecast to FY end, renewals, top vendors, cost per asset/system; export CSV/XLSX.

## 4. Non-functional requirements

| ID | Requirement | Target |
|---|---|---|
| NFR-1 | Install time | Docker: < 10 min. No-Docker: < 20 min on Windows following README |
| NFR-2 | Hardware | Runs on 2 vCPU / 2 GB RAM with SQLite for 200 users, 10 agents |
| NFR-3 | Performance | List/search p95 < 500 ms with 100k tickets (SQLite/SQL Server/PostgreSQL) |
| NFR-4 | Database | Same features on SQLite, SQL Server 2017+, PostgreSQL 15+; CI tests all three |
| NFR-5 | Availability | Single instance; restart-safe jobs; documented backup/restore |
| NFR-6 | Security | OWASP ASVS 5.0 L1 + selected L2 ([06](06-security.md)) |
| NFR-7 | Accessibility | WCAG 2.2 AA on main flows |
| NFR-8 | i18n | English complete; 100% of UI text via i18n keys; admin can add a language with no code change; Thai/Japanese text in data, email and search works correctly |
| NFR-9 | Browsers | Latest Edge, Chrome, Firefox, Safari; mobile Safari/Chrome |
| NFR-10 | Maintainability | TypeScript strict; tests ≥ 70% on domain logic; lint + format in CI |
| NFR-11 | AI-friendliness | `AGENTS.md`, module READMEs, ADRs, OpenAPI spec, seed data, one-command dev setup |
| NFR-12 | Observability | Structured JSON logs, `/health` and `/ready` endpoints, request IDs |
| NFR-13 | Upgrades | `npm run migrate` / container start applies migrations automatically; release notes |

## 5. Key user stories (acceptance tests come from these)

1. *As an end user*, I type "printer not working" in the portal, see two KB articles, and if they don't help I submit an incident in under 1 minute.
2. *As an end user*, I request a new laptop from the catalogue; my manager approves from an email link; IT receives the ticket with the approved form data.
3. *As an end user*, I email `it@company` and get an auto-reply with ticket number; my reply email adds a comment to the same ticket.
4. *As an agent*, I open "Unassigned in my teams", take a ticket with one key, reply using a canned response, and set it to Pending; SLA pauses.
5. *As a team lead*, I see tickets breaching in the next hour and reassign one.
6. *As an admin*, I add a new category, a new SLA rule and a Thai translation for a catalogue item without restarting the server.
7. *As an admin*, I switch from SQLite to SQL Server by running a documented migration command and changing `DATABASE_PROVIDER`/`DATABASE_URL`.
8. *As an admin*, I add Thai in Admin → Languages (create from English, export JSON, translate, import), enable it, and translate category names — without restarting the server.
9. *As an IT manager*, before the yearly IT audit I export (a) all users with access to SAP and their roles, (b) all privileged accounts, (c) leavers in the year with access-removal dates and ticket references — in under 5 minutes.
10. *As a system owner*, I receive an access review, mark two users "remove", and see removal tickets created automatically. (S)
11. *As an IT manager*, I see this fiscal year's IT budget vs actual vs committed by category, and a laptop request over the remaining budget goes to the budget owner before IT can order it.

## 6. Out of scope for V1
Problem, Change, CMDB relations, PC agent, LINE/WhatsApp, SSO, AI features, multi-tenant, mobile native apps, phone/CTI integration, chat widget, time-tracking billing, contracts/licence compliance (V1 has recurring costs + renewals only), GL/SAP posting, depreciation. Purchase requisitions/orders, goods receipt, vendor invoices, payment records and accounting export are **v1.1** ([13-purchasing](13-purchasing.md)).
