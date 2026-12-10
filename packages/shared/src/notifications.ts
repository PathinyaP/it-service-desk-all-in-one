import { z } from 'zod';
import type { NotificationEvent } from './profile.ts';

/**
 * Notifications (docs/04-workflows.md §6, FR-NTF-1/2/5): event → rules → recipients → channel by
 * user preference → template (event × channel × locale) → delivery log.
 */
export const NOTIFY_EVENTS = [
  'ticket.created',
  'ticket.assigned',
  'ticket.commented',
  'ticket.mentioned',
  'ticket.pending',
  'ticket.resolved',
  'approval.requested',
  /** The extra budget step of an over-budget request (docs/12 §3.2). */
  'approval.over_budget',
  'sla.warning',
  'sla.breached',
  /** A recurring cost's notice period started (docs/12 §3.4); no ticket needed. */
  'budget.renewal_due',
  /** Sent by an automation rule's notify action (docs/04 §7), never by a notification rule. */
  'automation.notify',
] as const;
export type NotifyEvent = (typeof NOTIFY_EVENTS)[number];

/** `TEAMS` posts to a Teams channel (a webhook), not to a person: its recipient is `TEAMS_CHANNEL`. */
export const NOTIFY_CHANNELS = ['IN_APP', 'EMAIL', 'TEAMS'] as const;
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number];

export const NOTIFY_RECIPIENTS = [
  'REQUESTER',
  'ASSIGNEE',
  /** Members of the ticket's team. */
  'TEAM',
  /** Members of the ticket's team while nobody is assigned. */
  'TEAM_UNASSIGNED',
  'TEAM_LEAD',
  'WATCHERS',
  'MENTIONED',
  'APPROVER',
  /** One named user (`recipientRef`). */
  'USER',
  /** The owner of the recurring cost (`budget.renewal_due`). */
  'OWNER',
  /** A Teams webhook (`recipientRef`); only with the `TEAMS` channel. */
  'TEAMS_CHANNEL',
] as const;
export type NotifyRecipient = (typeof NOTIFY_RECIPIENTS)[number];

/** The profile switch that governs an event; `null` = always sent (an @mention). */
export const NOTIFY_PREFERENCE: Readonly<Record<NotifyEvent, NotificationEvent | null>> = {
  'ticket.created': 'ticketCreatedInTeam',
  'ticket.assigned': 'ticketAssigned',
  // Chosen per comment: `requesterReplied` when the requester wrote it, else `agentReplied`.
  'ticket.commented': 'agentReplied',
  'ticket.mentioned': null,
  'ticket.pending': 'ticketStatusChanged',
  'ticket.resolved': 'ticketStatusChanged',
  'approval.requested': 'approvalRequested',
  'approval.over_budget': 'approvalRequested',
  'sla.warning': 'slaWarning',
  'sla.breached': 'slaWarning',
  'budget.renewal_due': null,
  'automation.notify': null,
};

const TICKET_VARS = [
  'recipient.name',
  'actor.name',
  'ticket.number',
  'ticket.title',
  'ticket.url',
  'requester.name',
  'assignee.name',
  'team.name',
] as const;

/** Placeholders a template of each event may use (`{{ticket.number}}` …); `org.name` always. */
export const NOTIFY_VARIABLES: Readonly<Record<NotifyEvent, readonly string[]>> = {
  'ticket.created': TICKET_VARS,
  'ticket.assigned': TICKET_VARS,
  'ticket.commented': [...TICKET_VARS, 'comment.text'],
  'ticket.mentioned': [...TICKET_VARS, 'comment.text'],
  'ticket.pending': [...TICKET_VARS, 'status.name'],
  'ticket.resolved': [...TICKET_VARS, 'status.name'],
  'approval.requested': [...TICKET_VARS, 'approval.url'],
  'approval.over_budget': [
    ...TICKET_VARS,
    'approval.url',
    'budget.line',
    'budget.estimate',
    'budget.available',
    'budget.over',
  ],
  'sla.warning': [...TICKET_VARS, 'sla.metric', 'sla.dueAt'],
  'sla.breached': [...TICKET_VARS, 'sla.metric', 'sla.dueAt'],
  'budget.renewal_due': [
    'recipient.name',
    'renewal.name',
    'renewal.date',
    'renewal.amount',
    'renewal.url',
  ],
  'automation.notify': [...TICKET_VARS, 'rule.name'],
};

// --- rules (admin) ---

export const notificationRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  event: z.enum(NOTIFY_EVENTS),
  recipientType: z.enum(NOTIFY_RECIPIENTS),
  /** User id for `USER`, webhook id for `TEAMS_CHANNEL`. */
  recipientRef: z.string().nullable(),
  recipientName: z.string().nullable(),
  channel: z.enum(NOTIFY_CHANNELS),
  isActive: z.boolean(),
  sortOrder: z.number().int(),
});
export type NotificationRule = z.infer<typeof notificationRuleSchema>;

const REF_RECIPIENTS: readonly NotifyRecipient[] = ['USER', 'TEAMS_CHANNEL'];

export const notificationRuleInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    event: z.enum(NOTIFY_EVENTS),
    recipientType: z.enum(NOTIFY_RECIPIENTS),
    recipientRef: z
      .string()
      .max(64)
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .default(null),
    channel: z.enum(NOTIFY_CHANNELS),
    isActive: z.boolean().default(true),
    sortOrder: z.number().int().min(0).max(100_000).default(0),
  })
  .refine((rule) => REF_RECIPIENTS.includes(rule.recipientType) === (rule.recipientRef !== null), {
    error: 'A user or Teams webhook is needed exactly when the recipient is USER or TEAMS_CHANNEL',
    path: ['recipientRef'],
  })
  .refine((rule) => (rule.channel === 'TEAMS') === (rule.recipientType === 'TEAMS_CHANNEL'), {
    error: 'Teams posts go to a Teams channel, and a Teams channel only gets Teams posts',
    path: ['channel'],
  })
  .refine((rule) => rule.event !== 'automation.notify', {
    error: 'Automation messages are sent by automation rules',
    path: ['event'],
  });
export type NotificationRuleInput = z.input<typeof notificationRuleInputSchema>;

// --- templates (admin) ---

export const notificationTemplateSchema = z.object({
  event: z.enum(NOTIFY_EVENTS),
  channel: z.enum(NOTIFY_CHANNELS),
  locale: z.string(),
  /** Email subject, or the in-app or Teams card title. */
  subject: z.string(),
  /** Email: HTML (sanitised). In-app and Teams: plain text. */
  body: z.string(),
  /** Saved by an admin; otherwise the built-in text from `locales/<lang>/email.json`. */
  isCustom: z.boolean(),
  updatedAt: z.iso.datetime().nullable(),
});
export type NotificationTemplate = z.infer<typeof notificationTemplateSchema>;

export const notificationTemplateKeySchema = z.object({
  event: z.enum(NOTIFY_EVENTS),
  channel: z.enum(NOTIFY_CHANNELS),
  locale: z.string().min(2).max(16),
});

export const notificationTemplateInputSchema = z.object({
  subject: z.string().trim().min(1).max(400),
  body: z.string().trim().min(1).max(100_000),
});

export const notificationPreviewInputSchema = notificationTemplateKeySchema.extend(
  notificationTemplateInputSchema.shape,
);

export const notificationPreviewSchema = z.object({
  subject: z.string(),
  /** Email: the full HTML message. In-app: the text. */
  body: z.string(),
});

// --- delivery log (admin) ---

export const DELIVERY_STATUSES = ['QUEUED', 'SENT', 'FAILED', 'SKIPPED'] as const;

export const deliveryLogQuerySchema = z.object({
  status: z.enum(DELIVERY_STATUSES).optional(),
  channel: z.enum(NOTIFY_CHANNELS).optional(),
  event: z.enum(NOTIFY_EVENTS).optional(),
});

export const deliveryLogEntrySchema = z.object({
  id: z.string(),
  channel: z.string(),
  recipient: z.string(),
  event: z.string().nullable(),
  status: z.enum(DELIVERY_STATUSES),
  attempts: z.number().int(),
  error: z.string().nullable(),
  sentAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type DeliveryLogEntry = z.infer<typeof deliveryLogEntrySchema>;

// --- in-app centre ---

export const inAppNotificationSchema = z.object({
  id: z.string(),
  event: z.string(),
  title: z.string(),
  body: z.string().nullable(),
  /** App path to open, e.g. `/portal/tickets/<id>`. */
  link: z.string().nullable(),
  readAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type InAppNotification = z.infer<typeof inAppNotificationSchema>;

export const inAppListQuerySchema = z.object({
  unreadOnly: z
    .enum(['true', 'false'])
    .transform((value) => value === 'true')
    .optional(),
});

export const inAppListSchema = z.object({
  items: z.array(inAppNotificationSchema),
  unread: z.number().int(),
});
export type InAppList = z.infer<typeof inAppListSchema>;
