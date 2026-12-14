# 05 — UI / UX

## 1. Principles
1. **Three workspaces, one app.** `/portal` (end user), `/agent` (IT staff), `/admin` (settings). One login; the role decides the landing page. Agents can switch to the portal view.
2. **Answer first, form second.** Portal search comes before any form (KB deflection).
3. **Few fields for users, more for agents.** End users choose *what* (category/catalogue item) and *how bad* (plain-language urgency: "I can't work" / "Work is slowed" / "Question"); IT sets the rest.
4. **Keyboard-first for agents.** Every common action has a shortcut; command palette (`Ctrl+K`).
5. **Settings next to where they act.** Admin pages show a live preview (templates, branding, forms).
6. **Calm visuals.** Neutral base, one brand colour, status colours only where they carry meaning (SLA, priority). Light + dark mode.
7. **Accessible by default.** WCAG 2.2 AA: contrast, focus rings, labels, no colour-only meaning, reduced-motion support.
8. **Thai/Japanese friendly.** Fonts with good Thai and CJK glyphs (e.g. Noto Sans Thai / Noto Sans JP fallbacks), line-height tuned for Thai tone marks, no truncation of short labels.

## 2. Navigation

```
Portal  ─ Home · Report a problem · Request something · My tickets · My approvals · Knowledge · (My assets)
Agent   ─ Views (left rail) · Ticket list/detail · Search · KB · Assets · Systems & access · Access reviews · Reports · Notifications
Auditor ─ Systems & access (read-only) · Audit reports · Audit log export
Admin   ─ Organisation · People · Service desk (types, statuses, categories, catalogue, SLA, automation)
          · Channels · Templates · Knowledge · Assets · Security · Languages · Data & backup · System
Everyone ─ Help (? in the top bar, `/help`): how-to topics for the workspaces and pages the user's role can open
```

## 3. Key screens

### Portal home (mobile and desktop)
```
┌─────────────────────────────────────────────┐
│ [Logo]  IT Help            🔔  TH ▾  (Name) │
├─────────────────────────────────────────────┤
│   How can we help you today?                │
│   [ 🔍 Search: e.g. "VPN", "new laptop"  ]  │
│                                             │
│   [ ⚠ Report a problem ] [ 🛒 Request ]     │
│                                             │
│   Announcements: Email slow 10:00–11:00     │
│   My open tickets (2)        See all →      │
│   ┌ INC-2026-00042  VPN not connecting  ●Open│
│   └ REQ-2026-00017  New laptop  ●Awaiting approval│
│   Popular articles                          │
└─────────────────────────────────────────────┘
```

### Agent workspace (desktop)
```
┌──────────┬─────────────────────────┬──────────────────────────────────┐
│ VIEWS    │ Unassigned in my teams  │ INC-2026-00042  VPN not connecting│
│ My open 8│ ☐ P1 INC-..42 VPN   12m │ Requester: Somchai K. (Finance)  │
│ Unassign3│ ☐ P3 REQ-..17 Laptop 2h │ Status [Open ▾] Prio [P2] Team [IT]│
│ Breaching│ ☐ P4 INC-..39 Printer 1d│ SLA: Resp ✓  Resolve 3h 12m left │
│ All open │                          │ ─ Conversation ───────────────── │
│ + view   │                          │ [Public reply | Internal note]   │
│          │                          │ Side: user info · assets · history│
└──────────┴─────────────────────────┴──────────────────────────────────┘
```

### Ticket creation (portal)
- Step 1: title (with live KB suggestions) → Step 2: category picker (icons, 2 levels max shown) → Step 3: description + attachments + "How does this affect you?" (maps to urgency) → Submit.
- Catalogue item: form from the form builder; shows approval info ("Your manager will approve this").

### Admin form builder
Drag field types (text, long text, number, date, select, multi-select, user picker, asset picker, file, checkbox, section header, info text). Field options: label per language, required, help text, conditional show (if field X = Y). Live preview in portal style.

## 4. Interaction details
- Optimistic updates with undo toast (assign, status change).
- Unsaved reply draft kept per ticket (localStorage, cleared on send).
- Relative times with exact time on hover; user's time zone.
- Empty states explain what to do next ("No tickets — great! Create a view to …").
- Errors: plain language + action; never raw stack traces.
- Toast + in-app notification centre; no blocking alert dialogs.
- Lists: virtualised for long queues; column picker; density toggle.

## 5. Design tokens
- Colours from settings: `--brand-primary`, `--brand-accent`; neutral scale; semantic: success, warning, danger, info.
- Priority colours: P1 red, P2 orange, P3 blue, P4 grey (with text labels, not colour only).
- SLA chip: green (> 25% left), amber (≤ 25%), red (breached).
- Radius 8 px, spacing scale 4 px, base font 14 px agent / 16 px portal.

## 6. Accessibility checklist (V1 exit)
- Full keyboard path for: login, portal submit, agent reply/assign/resolve, admin save.
- axe-core automated checks in Playwright on main pages (0 serious/critical).
- Screen-reader labels on icon buttons; live regions for toasts.
- Contrast ≥ 4.5:1 text; focus visible; target size ≥ 24×24 px.
