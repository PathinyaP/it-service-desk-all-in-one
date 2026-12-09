import { z } from 'zod';

/**
 * Email channels (docs/08-channels.md: email out / email in, docs/04-workflows.md §5).
 * One `ChannelConfig` row per connection: SMTP sends, IMAP receives, Microsoft Graph does either
 * or both for one mailbox. Secrets (`password`, `clientSecret`) are stored encrypted and never
 * returned; on update an empty or missing secret keeps the stored one.
 */
export const MAIL_CHANNEL_KINDS = ['SMTP', 'IMAP', 'GRAPH_MAIL'] as const;
export type MailChannelKind = (typeof MAIL_CHANNEL_KINDS)[number];

export const MAIL_DIRECTIONS = ['OUT', 'IN', 'BOTH'] as const;
export type MailDirection = (typeof MAIL_DIRECTIONS)[number];

export const SMTP_SECURITY = ['TLS', 'STARTTLS', 'NONE'] as const;

/** Config keys that hold a secret, per kind. */
export const MAIL_SECRET_FIELDS: Readonly<Record<MailChannelKind, string>> = {
  SMTP: 'password',
  IMAP: 'password',
  GRAPH_MAIL: 'clientSecret',
};

const host = z.string().trim().min(1).max(253);
const port = z.number().int().min(1).max(65_535);
const address = z.string().trim().toLowerCase().max(320).pipe(z.email());
const text = (max: number) => z.string().trim().max(max);
const secret = z.string().max(1000).optional();
const folder = z.string().trim().min(1).max(200);
/** Optional routing of new tickets from this mailbox (FR: mailboxes → teams/categories). */
const routing = {
  teamId: z.string().max(64).nullable().default(null),
  categoryId: z.string().max(64).nullable().default(null),
};

export const smtpConfigSchema = z.object({
  host,
  port,
  security: z.enum(SMTP_SECURITY),
  username: text(320).default(''),
  password: secret,
  fromAddress: address,
  fromName: text(200).default(''),
});

export const imapConfigSchema = z.object({
  host,
  port,
  /** TLS from the start (port 993); otherwise STARTTLS when the server offers it. */
  tls: z.boolean(),
  username: text(320).min(1),
  password: secret,
  /** The support address, so the desk ignores mail it sent itself (loop protection). */
  address,
  folder: folder.default('INBOX'),
  /** Processed mail is moved here (created when missing). */
  processedFolder: folder.default('Processed'),
  ...routing,
});

export const graphMailConfigSchema = z.object({
  tenantId: text(100).min(1),
  clientId: text(100).min(1),
  clientSecret: secret,
  /** The shared mailbox the app registration may use (application access policy). */
  mailbox: address,
  fromName: text(200).default(''),
  ...routing,
});

export type SmtpConfig = z.infer<typeof smtpConfigSchema>;
export type ImapConfig = z.infer<typeof imapConfigSchema>;
export type GraphMailConfig = z.infer<typeof graphMailConfigSchema>;
export type MailConfig = SmtpConfig | ImapConfig | GraphMailConfig;

const channelBase = {
  name: z.string().trim().min(1).max(100),
  isEnabled: z.boolean().default(false),
};

export const mailChannelInputSchema = z.discriminatedUnion('kind', [
  z.object({ ...channelBase, kind: z.literal('SMTP'), config: smtpConfigSchema }),
  z.object({ ...channelBase, kind: z.literal('IMAP'), config: imapConfigSchema }),
  z.object({
    ...channelBase,
    kind: z.literal('GRAPH_MAIL'),
    direction: z.enum(MAIL_DIRECTIONS),
    config: graphMailConfigSchema,
  }),
]);
export type MailChannelInput = z.input<typeof mailChannelInputSchema>;

/** SMTP only sends and IMAP only receives; Graph does what the admin chose. */
export function mailDirectionOf(input: z.infer<typeof mailChannelInputSchema>): MailDirection {
  if (input.kind === 'SMTP') return 'OUT';
  if (input.kind === 'IMAP') return 'IN';
  return input.direction;
}

export const mailChannelSchema = z.object({
  id: z.string(),
  kind: z.enum(MAIL_CHANNEL_KINDS),
  name: z.string(),
  direction: z.enum(MAIL_DIRECTIONS),
  isEnabled: z.boolean(),
  /** The saved config without its secret. */
  config: z.record(z.string(), z.unknown()),
  /** A secret is stored (password / client secret). */
  secretSet: z.boolean(),
  updatedAt: z.iso.datetime(),
});
export type MailChannel = z.infer<typeof mailChannelSchema>;

export const mailChannelListSchema = z.object({ items: z.array(mailChannelSchema) });

export const mailTestRequestSchema = z.object({
  /** Outgoing channels: also send a test message to this address. */
  to: address.optional(),
});

export const mailTestResultSchema = z.object({
  ok: z.boolean(),
  /** What went wrong (the server's answer), when not ok. */
  error: z.string().nullable(),
});
export type MailTestResult = z.infer<typeof mailTestResultSchema>;

// --- inbound messages ---

export const INBOUND_STATUSES = ['RECEIVED', 'PROCESSED', 'IGNORED', 'HELD', 'FAILED'] as const;
export type InboundStatus = (typeof INBOUND_STATUSES)[number];

/** What happens to mail from an address that belongs to no user (docs/04-workflows.md §5). */
export const UNKNOWN_SENDER_RULES = ['CREATE_USER', 'HOLD', 'REJECT'] as const;
export type UnknownSenderRule = (typeof UNKNOWN_SENDER_RULES)[number];

export const inboundMessageSchema = z.object({
  id: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  fromAddress: z.string(),
  subject: z.string().nullable(),
  status: z.enum(INBOUND_STATUSES),
  ticketId: z.string().nullable(),
  ticketNumber: z.string().nullable(),
  /** Why it was ignored, held or failed. */
  error: z.string().nullable(),
  receivedAt: z.iso.datetime(),
});
export type InboundMessage = z.infer<typeof inboundMessageSchema>;

export const inboundListQuerySchema = z.object({
  status: z.enum(INBOUND_STATUSES).optional(),
});

export const inboundListSchema = z.object({ items: z.array(inboundMessageSchema) });
