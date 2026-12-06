# ADR-004 — Channel scope: Email + Teams in V1, LINE/WhatsApp in V2

- Status: Accepted (2026-12-06)

## Context
- Email is universal and the main channel for ticket replies.
- Microsoft 365 is disabling SMTP Basic auth by default from end of Dec 2026 → Graph/OAuth needed.
- Teams old incoming webhooks (Office 365 Connectors) were retired May 2026 → Workflows webhooks.
- LINE Notify ended Mar 2025 → LINE Messaging API needs an Official Account and has message quotas (Thai Free plan 300/month; Reply API cap 25,000/month from Feb 2027).
- WhatsApp Cloud API is paid per message; service replies charged from Oct 2026.

## Decision
V1 ships a generic `ChannelProvider` interface with Email (SMTP, IMAP, Graph), Teams Workflows webhook and in-app. LINE and WhatsApp follow in V2 using the same interface. WhatsApp off by default.

## Consequences
- + V1 stays smaller; channel design proven with email first.
- − Thai users who prefer LINE wait for V2.
