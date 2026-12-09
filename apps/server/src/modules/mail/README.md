# modules/mail

Email channels (docs/08-channels.md: email out / email in) and email-to-ticket (docs/04-workflows.md §5).

- **Channels** (`channels.ts`, `ChannelConfig` rows of kind `SMTP`, `IMAP`, `GRAPH_MAIL`): SMTP only
  sends, IMAP only receives, Microsoft Graph sends, receives or both for one mailbox. The secret
  (`password` / `clientSecret`) is encrypted with a key from `APP_SECRET` (purpose `mail-channels`)
  bound to the row id, never returned (`secretSet` instead) and kept when an update leaves it empty.
  Admin → Email channels (`settings.channels.write`; list with `settings.read`), "Test" signs in and
  can send a test message at once. Changes are audited (`mail.channel.*`, secret masked).
- **Transports** (`transport.ts`): nodemailer (SMTP), ImapFlow (IMAP), `fetch` for Graph (client
  credentials; MIME `sendMail`; unread inbox messages, `$value`, then marked read). Tests inject a
  fake `TransportFactory` (`buildApp({ mailTransports })`).
- **Email out** (`outbox.ts`): `queue()` writes a `DeliveryLog` row (`QUEUED`) and a `mail.send` job
  whose payload is encrypted (purpose `mail-queue`: reset and approval links). The job composes MIME
  once and sends through the first enabled outgoing channel; 5 attempts with the runner's back-off,
  then `FAILED`. `SENT` rows keep our Message-ID. Ticket mail gets `[<number>]` in the subject (unless
  the template has it), Message-ID `<itdesk.<ticketId>.<random>@<from domain>>`, In-Reply-To the
  ticket's `emailThreadKey`, Reply-To the first incoming mailbox, and `Auto-Submitted:
  auto-generated`. No enabled channel: notifications are logged `SKIPPED`, a password reset warns.
- **Email in** (`inbox.ts`, job `mail.poll` every 60 s): up to 50 messages per mailbox and poll;
  IMAP moves each handled message to the processed folder, Graph marks it read. Each message gets an
  `InboundMessage` row (dedupe on Message-ID per channel) and its raw `.eml` as a system file
  (`InboundMessage` entity). Then:
  1. ignored: no sender, automated (`Auto-Submitted`, `Precedence: bulk/junk/list`, `X-Autoreply`,
     Exchange OOF, `List-Id`, bounces, `noreply` senders), or sent from one of our own addresses;
  2. sender: an active user; an inactive one is `HELD`; unknown → `mail.unknownSender`
     (`HOLD` default, `CREATE_USER` = end user with the `requester` role, `REJECT` = polite reply);
  3. existing ticket: our Message-ID in In-Reply-To/References, a stored Message-ID (comment
     `externalId`, ticket `emailThreadKey`), then `[INC-2026-00042]` / `[#…]` in the subject. The
     reply (quotes and `-- ` signature stripped, `parse.ts`) is added as a public comment **as the
     sender**, with the normal comment rules; if they may not reply there (not their ticket, closed,
     merged) a new ticket opens instead;
  4. new ticket: source `EMAIL`, title = subject, body = sanitised HTML, the mailbox's team and
     category; the requester gets the `ticket.created` mail (the "auto-reply with number").
  Attachments go through the normal upload checks (types not allowed are left out). Mail over
  `mail.maxSizeMb` is logged `FAILED`. Charsets (TIS-620, ISO-2022-JP …) are decoded by mailparser;
  `test/fixtures/mail/*.eml` is the corpus.
- **Received mail** (`/api/v1/mail-inbound`, Agent → Received mail, `ticket.update.all`): list by
  status; accept (`HELD`/`FAILED` run again, unknown sender becomes an end user) or discard; audited.
- Not built: SMTP OAuth2 (XOAUTH2; use Graph for Microsoft 365), IMAP IDLE, Graph delta query and
  change notifications (V2), several outgoing channels per team, downloading the raw `.eml` in the UI,
  retention of `InboundMessage` rows and raw files (M12 retention job).
