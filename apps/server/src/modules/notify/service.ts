import {
  NOTIFY_PREFERENCE,
  fromCents,
  toCents,
  notificationPreferenceKey,
  type InAppList,
  type NotificationEvent,
  type NotifyEvent,
  type NotifyRecipient,
  type RequestBudget,
  type SlaMetric,
} from '@itdesk/shared';
import type { EventBus } from '../../core/events/bus.ts';
import { NotFoundError } from '../../core/errors.ts';
import { richTextToPlain } from '../../core/html.ts';
import type { I18nService } from '../../core/i18n/service.ts';
import type { TeamsCard } from '../teams/card.ts';
import '../approvals/events.ts';
import '../budget/recurring.ts';
import '../sla/clocks.ts';
import '../tickets/events.ts';
import type { NotifyRepository, Recipient, RuleRow, TicketFacts } from './repo.ts';
import type { Templates, Vars } from './templates.ts';

/** What happened, beyond the ticket: who did it and event-specific facts. */
export interface DispatchContext {
  /** `null` for events without a ticket (a renewal notice without its ticket). */
  ticketId: string | null;
  /** Never notified about their own action; `null` for system events (SLA). */
  actorId: string | null;
  comment?: { html: string; fromRequester: boolean; internal: boolean };
  mentionedIds?: readonly string[];
  approval?: { id: string; approverId: string };
  sla?: { metric: SlaMetric; dueAt: Date };
  budget?: RequestBudget | null;
  renewal?: {
    id: string;
    name: string;
    /** `yyyy-mm-dd`. */
    date: string;
    amount: string;
    currency: string;
    ownerUserId: string | null;
  };
  /** The automation rule whose notify action sent it. */
  automation?: { ruleName: string };
}

/** Queues an email (module mail); `false` when no outgoing channel is enabled. */
export interface NotifyMailer {
  queue(mail: {
    to: string;
    subject: string;
    html: string;
    text: string;
    event: string;
    ticket?: { id: string; number: string };
  }): Promise<boolean>;
}

/** Queues a Teams card (module teams); `false` when the webhook is gone or turned off. */
export interface NotifyTeams {
  queue(webhookId: string, card: TeamsCard, event: string): Promise<boolean>;
}

/** Pushed to open bells (server-sent events); the browser refetches the list. */
export interface LiveMessage {
  id: string;
}

const AGENT_PERMISSIONS = [
  'ticket.read.team',
  'ticket.read.all',
  'ticket.update.team',
  'ticket.update.all',
];
const PREF_CHANNEL = { EMAIL: 'email', IN_APP: 'inApp' } as const;
/** Channels that reach a person (Teams reaches a channel). */
type PersonChannel = keyof typeof PREF_CHANNEL;
const RECURRING_PATH = '/agent/recurring-costs';
const SLA_METRIC_KEY = {
  FIRST_RESPONSE: 'common:sla.metric.firstResponse',
  NEXT_RESPONSE: 'common:sla.metric.nextResponse',
  RESOLUTION: 'common:sla.metric.resolution',
} as const;

/**
 * Notifications (docs/04-workflows.md §6): a domain event → active rules → recipients (never the
 * actor; internal notes only to those who may read them) → profile switch → template in the
 * recipient's language → in-app row or email, each written to the delivery log.
 *
 * Runs inside the event handler: a few queries per event and in-app rows are cheap. Emails are
 * queued as `mail.send` jobs (module mail), or logged SKIPPED when no outgoing channel is enabled.
 */
export class NotifyService {
  private readonly repo: NotifyRepository;
  private readonly templates: Templates;
  private readonly i18n: I18nService;
  private readonly permissionsOf: (userId: string) => Promise<readonly string[]>;
  private readonly approvalToken: (approvalId: string) => Promise<string>;
  private readonly orgName: () => Promise<string>;
  private readonly orgLocale: () => Promise<string>;
  private readonly baseUrl: string;
  private readonly mailer: NotifyMailer | null;
  private readonly teams: NotifyTeams | null;
  private readonly orgTimeZone: () => Promise<string>;
  private readonly now: () => Date;
  private readonly listeners = new Set<{ userId: string; send: (m: LiveMessage) => void }>();

  constructor(options: {
    repo: NotifyRepository;
    templates: Templates;
    i18n: I18nService;
    permissionsOf: (userId: string) => Promise<readonly string[]>;
    approvalToken: (approvalId: string) => Promise<string>;
    orgName: () => Promise<string>;
    orgLocale: () => Promise<string>;
    appBaseUrl: string;
    mailer?: NotifyMailer;
    teams?: NotifyTeams;
    orgTimeZone?: () => Promise<string>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.templates = options.templates;
    this.i18n = options.i18n;
    this.permissionsOf = options.permissionsOf;
    this.approvalToken = options.approvalToken;
    this.orgName = options.orgName;
    this.orgLocale = options.orgLocale;
    this.baseUrl = options.appBaseUrl.replace(/\/+$/, '');
    this.mailer = options.mailer ?? null;
    this.teams = options.teams ?? null;
    this.orgTimeZone = options.orgTimeZone ?? (() => Promise.resolve('UTC'));
    this.now = options.now ?? (() => new Date());
  }

  /** Domain events → notification events. */
  subscribe(bus: EventBus): void {
    bus.on('ticket.created', async (e) => {
      const context = { ticketId: e.ticketId, actorId: e.actorId };
      // Email-to-ticket: the requester is the actor but still gets the number (docs/04 §5).
      const fromEmail = e.source === 'EMAIL' ? { ...context, actorId: null } : context;
      await this.dispatch('ticket.created', fromEmail);
      if (e.assigneeId) await this.dispatch('ticket.assigned', context);
    });
    bus.on('ticket.changed', async (e) => {
      const context = { ticketId: e.ticketId, actorId: e.actorId };
      if (e.kinds.includes('ASSIGNED')) await this.dispatch('ticket.assigned', context);
      if (e.statusCategory?.to === 'PENDING') await this.dispatch('ticket.pending', context);
      if (e.statusCategory?.to === 'RESOLVED') await this.dispatch('ticket.resolved', context);
    });
    bus.on('ticket.commented', async (e) => {
      const html = (await this.repo.commentBody(e.commentId)) ?? '';
      const internal = e.visibility === 'INTERNAL';
      const base = {
        ticketId: e.ticketId,
        actorId: e.authorId,
        comment: { html, fromRequester: e.fromRequester, internal },
      };
      if (!internal) await this.dispatch('ticket.commented', base);
      if (e.mentionedUserIds.length > 0) {
        await this.dispatch('ticket.mentioned', { ...base, mentionedIds: e.mentionedUserIds });
      }
    });
    bus.on('approval.requested', async (e) => {
      for (const id of e.approvalIds) {
        const approval = await this.repo.approval(id);
        if (!approval) continue;
        await this.dispatch(e.overBudget ? 'approval.over_budget' : 'approval.requested', {
          ticketId: e.ticketId,
          actorId: null,
          approval: { id, approverId: approval.approverId },
          budget: e.budget,
        });
      }
    });
    bus.on('budget.renewal_due', (e) =>
      this.dispatch('budget.renewal_due', {
        ticketId: e.ticketId,
        actorId: null,
        renewal: {
          id: e.recurringCostId,
          name: e.name,
          date: e.renewalDate,
          amount: e.amount,
          currency: e.currency,
          ownerUserId: e.ownerUserId,
        },
      }),
    );
    for (const stage of ['sla.warning', 'sla.breached'] as const) {
      bus.on(stage, (e) =>
        this.dispatch(stage, {
          ticketId: e.ticketId,
          actorId: null,
          sla: { metric: e.metric, dueAt: e.dueAt },
        }),
      );
    }
  }

  /**
   * An automation rule's notify action (docs/04 §7): one recipient type on one channel, with the
   * `automation.notify` template; the system is the actor, so nobody is left out as the actor.
   */
  async direct(
    ticketId: string,
    ruleName: string,
    target: {
      recipientType: NotifyRecipient;
      recipientRef: string | null;
      channel: 'IN_APP' | 'EMAIL';
    },
  ): Promise<void> {
    const rule = {
      id: '',
      name: ruleName,
      event: 'automation.notify',
      isActive: true,
      sortOrder: 0,
    };
    await this.dispatch(
      'automation.notify',
      { ticketId, actorId: null, automation: { ruleName } },
      [{ ...rule, ...target }],
    );
  }

  /** `rules`: given by the caller (automation) instead of the event's active rules. */
  async dispatch(
    event: NotifyEvent,
    context: DispatchContext,
    given?: readonly RuleRow[],
  ): Promise<void> {
    const rules = given ?? (await this.repo.activeRules(event));
    if (rules.length === 0) return;
    const ticket = context.ticketId ? await this.repo.ticket(context.ticketId) : null;
    if (context.ticketId && !ticket) return;

    // A Teams channel is not a person: one card per webhook, however many rules name it.
    const webhookIds = new Set(
      rules.flatMap((r) => (r.channel === 'TEAMS' && r.recipientRef ? [r.recipientRef] : [])),
    );
    if (webhookIds.size > 0) await this.postTeams(event, [...webhookIds], ticket, context);

    // user → channels, each pair once however many rules name it
    const wanted = new Map<string, Set<PersonChannel>>();
    for (const rule of rules) {
      if (rule.channel === 'TEAMS') continue;
      for (const userId of await this.recipients(rule, ticket, context)) {
        if (userId === context.actorId) continue;
        const channels = wanted.get(userId) ?? new Set<PersonChannel>();
        channels.add(rule.channel as PersonChannel);
        wanted.set(userId, channels);
      }
    }
    if (wanted.size === 0) return;

    const users = await this.repo.users([...wanted.keys()]);
    const prefEvent = preferenceOf(event, context);
    const prefKeys = prefEvent
      ? (['email', 'inApp'] as const).map((c) => notificationPreferenceKey(c, prefEvent))
      : [];
    const prefs = await this.repo.preferences(
      users.map((u) => u.id),
      prefKeys,
    );
    const shared = await this.sharedVars(ticket, context);

    for (const user of users) {
      const permissions = await this.permissionsOf(user.id);
      // An internal note never reaches someone who may not read internal notes.
      if (context.comment?.internal && !permissions.includes('ticket.internal.read')) continue;
      const isAgent = permissions.some((p) => AGENT_PERMISSIONS.includes(p));
      for (const channel of wanted.get(user.id) ?? []) {
        const off =
          prefEvent !== null &&
          prefs.get(user.id)?.get(notificationPreferenceKey(PREF_CHANNEL[channel], prefEvent)) ===
            'false';
        await this.deliver(event, channel, user, ticket, context, shared, isAgent, off);
      }
    }
  }

  private async deliver(
    event: NotifyEvent,
    channel: PersonChannel,
    user: Recipient,
    ticket: TicketFacts | null,
    context: DispatchContext,
    shared: Record<string, string>,
    isAgent: boolean,
    off: boolean,
  ): Promise<void> {
    const recipient = channel === 'EMAIL' ? (user.email ?? `user:${user.id}`) : `user:${user.id}`;
    const skip = (error: string) =>
      this.repo.logDelivery({ channel, recipient, event, status: 'SKIPPED', error });
    if (off) {
      await skip('Turned off in the profile');
      return;
    }

    const locale = this.i18n.resolve([user.locale], await this.orgLocale());
    const link = await this.linkFor(event, ticket, user, context, isAgent);
    const vars: Vars = {
      ...shared,
      'recipient.name': user.displayName,
      [context.renewal ? 'renewal.url' : 'ticket.url']: `${this.baseUrl}${link.app}`,
      ...(link.approval ? { 'approval.url': link.approval } : {}),
      ...(context.sla
        ? {
            'sla.metric': this.i18n.t(locale, SLA_METRIC_KEY[context.sla.metric]),
            'sla.dueAt': formatTime(context.sla.dueAt, locale, user.timeZone),
          }
        : {}),
    };
    const template = await this.templates.find(event, channel, locale);

    if (channel === 'IN_APP') {
      const { title, body } = this.templates.renderInApp(template, vars);
      const id = await this.repo.createInApp({
        userId: user.id,
        kind: event,
        title,
        body,
        link: link.app,
        entity: ticket ? 'ticket' : 'RecurringCost',
        entityId: ticket?.id ?? context.renewal?.id ?? null,
      });
      await this.repo.logDelivery({
        channel,
        recipient,
        event,
        notificationId: id,
        status: 'SENT',
        sentAt: this.now(),
      });
      this.push(user.id, { id });
      return;
    }
    if (!user.email) {
      await skip('No email address');
      return;
    }
    const mail = await this.templates.renderEmail(template, vars, locale);
    const queued = await this.mailer?.queue({
      to: user.email,
      ...mail,
      event,
      ...(ticket ? { ticket: { id: ticket.id, number: ticket.number } } : {}),
    });
    if (!queued) await skip('No email channel configured');
  }

  /**
   * Teams card in the organisation's language: the TEAMS template, then the ticket's facts. The
   * channel is a room of unknown people: no internal note text, no signed approval link.
   */
  private async postTeams(
    event: NotifyEvent,
    webhookIds: readonly string[],
    ticket: TicketFacts | null,
    context: DispatchContext,
  ): Promise<void> {
    const [locale, timeZone, shared, sla] = await Promise.all([
      this.orgLocale().then((l) => this.i18n.resolve([], l)),
      this.orgTimeZone(),
      this.sharedVars(
        ticket,
        context.comment?.internal ? { ...context, comment: undefined } : context,
      ),
      context.sla || !ticket
        ? Promise.resolve(context.sla ?? null)
        : this.repo.nextSlaDue(ticket.id),
    ]);
    const url = ticket
      ? `${this.baseUrl}/agent/tickets?view=all&id=${ticket.id}`
      : `${this.baseUrl}${RECURRING_PATH}`;
    const slaText = sla
      ? `${this.i18n.t(locale, SLA_METRIC_KEY[sla.metric])}: ${formatTime(sla.dueAt, locale, timeZone)}`
      : '';
    const vars: Vars = {
      ...shared,
      'recipient.name': '',
      'ticket.url': url,
      'renewal.url': url,
      ...(context.sla
        ? {
            'sla.metric': this.i18n.t(locale, SLA_METRIC_KEY[context.sla.metric]),
            'sla.dueAt': formatTime(context.sla.dueAt, locale, timeZone),
          }
        : {}),
    };
    const { title, body } = this.templates.renderInApp(
      await this.templates.find(event, 'TEAMS', locale),
      vars,
    );
    const label = (key: string) => this.i18n.t(locale, `email:teams.fact.${key}`);
    const card = {
      title,
      text: body,
      facts: [
        ...(ticket
          ? ([
              [label('ticket'), `${ticket.number} ${ticket.title}`],
              [label('priority'), this.i18n.t(locale, `common:ticket.priority.${ticket.priority}`)],
              [label('status'), ticket.statusLabel],
              [label('team'), vars['team.name'] ?? ''],
              [label('assignee'), vars['assignee.name'] ?? ''],
              [label('sla'), slaText],
            ] as const)
          : []),
        [label('renewal'), vars['renewal.name'] ?? ''],
        [label('renewalDate'), vars['renewal.date'] ?? ''],
        [label('amount'), vars['renewal.amount'] ?? ''],
        [label('budgetLine'), vars['budget.line'] ?? ''],
        [label('over'), vars['budget.over'] ?? ''],
      ] as const,
      url,
      openLabel: this.i18n.t(locale, 'email:teams.open'),
    };
    for (const webhookId of webhookIds) {
      const queued = await this.teams?.queue(webhookId, card, event);
      if (!queued) {
        await this.repo.logDelivery({
          channel: 'TEAMS',
          recipient: `teams:${webhookId}`,
          event,
          status: 'SKIPPED',
          error: 'Teams webhook deleted or turned off',
        });
      }
    }
  }

  private async recipients(
    rule: RuleRow,
    ticket: TicketFacts | null,
    context: DispatchContext,
  ): Promise<readonly string[]> {
    const one = (id: string | null | undefined) => (id ? [id] : []);
    switch (rule.recipientType as NotifyRecipient) {
      case 'REQUESTER':
        return one(ticket?.requesterId);
      case 'ASSIGNEE':
        return one(ticket?.assigneeId);
      case 'TEAM':
        return ticket?.teamId ? this.repo.teamMemberIds(ticket.teamId, false) : [];
      case 'TEAM_UNASSIGNED':
        return ticket?.teamId && !ticket.assigneeId
          ? this.repo.teamMemberIds(ticket.teamId, false)
          : [];
      case 'TEAM_LEAD':
        return ticket?.teamId ? this.repo.teamMemberIds(ticket.teamId, true) : [];
      case 'WATCHERS':
        return ticket ? this.repo.watcherIds(ticket.id) : [];
      case 'OWNER':
        return one(context.renewal?.ownerUserId);
      case 'MENTIONED':
        return context.mentionedIds ?? [];
      case 'APPROVER':
        return one(context.approval?.approverId);
      case 'USER':
        return one(rule.recipientRef);
      case 'TEAMS_CHANNEL':
        return [];
    }
  }

  private async sharedVars(
    ticket: TicketFacts | null,
    context: DispatchContext,
  ): Promise<Record<string, string>> {
    const [orgName, actor, requester, assignee, team] = await Promise.all([
      this.orgName(),
      this.repo.userName(context.actorId),
      this.repo.userName(ticket?.requesterId ?? null),
      this.repo.userName(ticket?.assigneeId ?? null),
      this.repo.teamName(ticket?.teamId ?? null),
    ]);
    const { budget, renewal } = context;
    return {
      'org.name': orgName,
      'actor.name': actor ?? orgName,
      ...(ticket
        ? {
            'ticket.number': ticket.number,
            'ticket.title': ticket.title,
            'requester.name': requester ?? '',
            'assignee.name': assignee ?? '',
            'team.name': team ?? '',
            'status.name': ticket.statusLabel,
          }
        : {}),
      ...(context.comment ? { 'comment.text': richTextToPlain(context.comment.html) } : {}),
      ...(context.automation ? { 'rule.name': context.automation.ruleName } : {}),
      ...(budget
        ? {
            'budget.line': budget.lineName ?? '',
            'budget.estimate': budget.estimatedCost,
            'budget.available': budget.available ?? '0.00',
            // No line: the whole estimate is over budget.
            'budget.over': fromCents(
              Math.max(0, toCents(budget.estimatedCost) - toCents(budget.available ?? '0')),
            ),
          }
        : {}),
      ...(renewal
        ? {
            'renewal.name': renewal.name,
            'renewal.date': renewal.date,
            'renewal.amount': `${renewal.amount} ${renewal.currency}`,
          }
        : {}),
    };
  }

  /** App path for the bell; approvers also get the signed email link (ADR-009). */
  private async linkFor(
    event: NotifyEvent,
    ticket: TicketFacts | null,
    user: Recipient,
    context: DispatchContext,
    isAgent: boolean,
  ): Promise<{ app: string; approval?: string }> {
    if ((event === 'approval.requested' || event === 'approval.over_budget') && context.approval) {
      const token = await this.approvalToken(context.approval.id);
      return {
        app: `/portal/approvals/${context.approval.id}`,
        approval: `${this.baseUrl}/portal/approve/${token}`,
      };
    }
    // A renewal without its ticket: the recurring costs page (needs `expense.read`).
    if (!ticket) return { app: RECURRING_PATH };
    return isAgent && user.id !== ticket.requesterId
      ? { app: `/agent/tickets?view=all&id=${ticket.id}` }
      : { app: `/portal/tickets/${ticket.id}` };
  }

  // --- in-app centre ---

  async list(userId: string, unreadOnly: boolean): Promise<InAppList> {
    const [rows, unread] = await Promise.all([
      this.repo.inApp(userId, unreadOnly),
      this.repo.unreadCount(userId),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        event: r.kind,
        title: r.title,
        body: r.body,
        link: r.link,
        readAt: r.readAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      })),
      unread,
    };
  }

  async markRead(userId: string, id: string): Promise<void> {
    if (!(await this.repo.inAppExists(userId, id))) throw new NotFoundError();
    await this.repo.markRead(userId, id, this.now());
  }

  async markAllRead(userId: string): Promise<void> {
    await this.repo.markRead(userId, null, this.now());
  }

  /** Returns the unsubscribe function. */
  listen(userId: string, send: (message: LiveMessage) => void): () => void {
    const listener = { userId, send };
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private push(userId: string, message: LiveMessage): void {
    for (const listener of this.listeners) if (listener.userId === userId) listener.send(message);
  }
}

/** The profile switch of this event; a reply depends on who wrote it. */
function preferenceOf(event: NotifyEvent, context: DispatchContext): NotificationEvent | null {
  if (event === 'ticket.commented') {
    return context.comment?.fromRequester ? 'requesterReplied' : 'agentReplied';
  }
  return NOTIFY_PREFERENCE[event];
}

function formatTime(at: Date, locale: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(at);
  } catch {
    return at.toISOString();
  }
}
