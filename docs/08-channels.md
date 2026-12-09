# 08 — Communication channels & PC agent

## 1. Channel framework

All channels implement one interface so new ones (Telegram, Slack, SMS) are add-ons:

```ts
// apps/server/src/channels/types.ts (design)
export interface ChannelProvider {
  key: 'email-smtp' | 'email-graph' | 'email-imap' | 'teams-workflow' | 'line' | 'whatsapp' | string;
  capabilities: { send: boolean; receive: boolean; interactive: boolean };
  configSchema: ZodSchema;                         // drives the admin settings form
  testConnection(cfg): Promise<TestResult>;        // "Test" button in admin
  send(msg: OutboundMessage, cfg): Promise<SendResult>;          // called by job runner
  parseInbound?(req: RawInbound, cfg): Promise<InboundMessage[]>; // webhook/poll → normalised
  verifyWebhook?(req, cfg): boolean;               // signature check
}
```

Normalised inbound message → `InboundMessage` table → `channel.inbound` job → ticket service (create/comment/approve).
Users are linked to external IDs in `UserChannelIdentity` (email address, LINE userId, WhatsApp phone).

## 2. V1 channels

### Email out
| Provider | Auth | When to use |
|---|---|---|
| SMTP | password or OAuth2 (XOAUTH2) | Any mail server, Gmail relay, on-prem Exchange |
| Microsoft Graph `sendMail` | App registration, client credentials (application permission, scoped to the support mailbox with Exchange RBAC for Applications / application access policy) | Microsoft 365 — recommended because SMTP Basic auth is being disabled |

### Email in
| Provider | Method |
|---|---|
| IMAP | ImapFlow, poll every 60 s, IDLE optional; move processed mail to folder |
| Microsoft Graph | Poll `/users/{mailbox}/mailFolders/inbox/messages` with delta query; mark read / move; (V2: change-notification subscription) |

> **As built (M10):** module `apps/server/src/modules/mail` (see its README). SMTP signs in with a
> password (XOAUTH2 not built; Microsoft 365 uses Graph). Graph reads unread inbox messages (oldest
> first, 50 per poll) and marks them read; the delta query, IMAP IDLE and change notifications are
> later. Outgoing MIME is composed once (nodemailer) and sent by SMTP or Graph `sendMail` (MIME), so
> the Message-ID and threading headers are ours on both.

### Microsoft Teams (notify only)
- Admin creates a Workflows "Post to a channel when a webhook request is received" flow and pastes the URL.
- We POST an Adaptive Card (ticket number, title, priority, SLA, "Open" button).
- Interactive approve in Teams = V3 (needs a bot/app registration).

> **As built (M10):** module `apps/server/src/modules/teams` (see its README). Admin → Teams
> webhooks stores the Workflows URL encrypted (https only, never shown again). A notification rule
> with channel Teams and recipient "Teams channel" posts a card (title and text from the `TEAMS`
> template, facts: ticket, priority, status, team, assignee, next SLA due, "Open ticket" button) in
> the organisation's language, as a `teams.post` job logged in the delivery log. Internal note text
> and signed approval links never go to Teams.

### In-app
- Bell + notification centre; SSE push.

## 3. V2 channels

### LINE (Messaging API)
- Needs a LINE Official Account + Messaging API channel (LINE Notify ended 31 Mar 2025).
- Features:
  1. **Account linking**: user opens portal → Profile → "Connect LINE" → shows QR (add OA as friend) + 6-digit code → user sends code in LINE → we store `userId`.
  2. **Notifications** (push): ticket updates, approval requests (Flex Message with Approve/Reject postback buttons).
  3. **Create/reply by chat**: message to OA → if open conversation ticket exists → comment; else guided quick-reply menu ("Report a problem", "My tickets", "Search KB").
  4. Rich menu with portal links.
- Cost control (Thailand): Free plan 300 messages/month; Basic THB 1,280 for 15,000; Pro THB 1,780 for 35,000 (ex VAT). Prefer **reply** messages (not counted against quota today); note LINE Thailand's 25,000/month free Reply API cap from 1 Feb 2027. Show monthly usage from the consumption API in admin; setting to limit LINE to "approvals + high priority only".
- Webhook security: verify `X-Line-Signature`.

### WhatsApp (Cloud API)
- Needs Meta Business account, WhatsApp Business Account, phone number, approved templates.
- Paid per delivered message; from 1 Oct 2026 service replies are also charged after 1,000 free per month; utility templates charged even inside the 24-h window. → **Off by default**, cost warning in admin.
- Same features as LINE using templates for out-of-window notifications.
- Never use unofficial WhatsApp Web automation (breaks terms of service).

### Others (community add-ons, not planned): Telegram bot (free), Slack app, SMS gateway.

## 4. PC agent (V2)

### Goals
Collect inventory automatically, link devices to users/assets, give technicians facts (OS, disk, uptime, last patch) when a ticket arrives. **Not** a remote-control or remote-execution tool in V2 (security risk) — read-only collection.

### Design
| Item | Choice |
|---|---|
| Language | Go — single static `.exe`, no runtime, cross-compile Windows/macOS/Linux |
| Install | MSI (WiX) or `agent.exe install --server https://desk.example --token <enrolment>`; GPO/Intune deployable |
| Runs as | Windows service (LocalSystem, read-only queries) |
| Collects | hostname, domain/Entra join, serial, manufacturer/model, BIOS, CPU, RAM, disks (size/free, BitLocker status), OS version/build, last boot, installed software (registry uninstall keys), last Windows Update install date, IP/MAC, logged-on user, monitors (S), antivirus status (Security Center) |
| Schedule | heartbeat every 15 min (tiny), full inventory daily + on boot; jitter |
| Transport | HTTPS POST JSON to `/api/v1/devices/inventory`; device token issued at enrolment; gzip |
| Server | `Device`, `DeviceSnapshot` (latest + diff), `DeviceSoftware`; match to `Asset` by serial → else suggest new asset; match user by UPN/email |
| UI | Asset page "Discovered data" tab; ticket side panel shows requester's devices with health warnings (disk < 10%, uptime > 30 days, no updates > 45 days) |
| Tray app (S) | "Get IT help" → opens portal with device pre-filled; screenshot attach |
| Fallback | PowerShell collector script that posts the same JSON (for orgs that cannot install an exe) |
| Import (S) | Accept GLPI Agent JSON inventory format |

Privacy: no keystrokes, no browsing history, no file contents. Collected fields listed in the admin UI and privacy notice.
