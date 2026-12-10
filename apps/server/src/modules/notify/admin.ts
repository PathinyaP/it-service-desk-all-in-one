import {
  NOTIFY_CHANNELS,
  NOTIFY_EVENTS,
  type DeliveryLogEntry,
  type NotificationRule,
  type NotificationTemplate,
  type deliveryLogQuerySchema,
  type notificationPreviewInputSchema,
  type notificationRuleInputSchema,
  type notificationTemplateInputSchema,
  type notificationTemplateKeySchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { AppError, NotFoundError, UnknownReferenceError } from '../../core/errors.ts';
import { sanitizeRichText } from '../../core/html.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { NotifyRepository, RuleData } from './repo.ts';
import type { Templates, Vars } from './templates.ts';

type TemplateKey = z.infer<typeof notificationTemplateKeySchema>;

/** Sample values for the template preview. */
function sampleVars(adminName: string, orgName: string, baseUrl: string): Vars {
  return {
    'org.name': orgName,
    'recipient.name': adminName,
    'actor.name': 'Alex Agent',
    'ticket.number': 'INC-2026-00042',
    'ticket.title': 'Printer on floor 3 does not print',
    'ticket.url': `${baseUrl}/portal/tickets/sample`,
    'requester.name': 'Sam Requester',
    'assignee.name': 'Alex Agent',
    'team.name': 'Service Desk',
    'status.name': 'Waiting for customer',
    'comment.text': 'Could you restart the printer and try again?',
    'approval.url': `${baseUrl}/portal/approvals`,
    'sla.metric': 'Resolve',
    'sla.dueAt': new Date().toISOString(),
    'budget.line': 'IT-HW · CC-100 · Laptops',
    'budget.estimate': '45000.00',
    'budget.available': '12000.00',
    'budget.over': '33000.00',
    'renewal.name': 'Microsoft 365 E3',
    'renewal.date': '2027-01-31',
    'renewal.amount': '250000.00 THB',
    'renewal.url': `${baseUrl}/agent/recurring-costs`,
    'rule.name': 'Escalate VIP tickets',
  };
}

/** Admin side of notifications (FR-NTF-2, FR-ADM-7): rules, templates with preview, delivery log. */
export class NotifyAdmin {
  private readonly repo: NotifyRepository;
  private readonly templates: Templates;
  private readonly audit: AuditService;
  private readonly locales: () => string[];
  private readonly orgName: () => Promise<string>;
  private readonly baseUrl: string;
  private readonly webhookName: (id: string) => Promise<string | null>;
  private readonly now: () => Date;

  constructor(options: {
    repo: NotifyRepository;
    templates: Templates;
    audit: AuditService;
    locales: () => string[];
    orgName: () => Promise<string>;
    appBaseUrl: string;
    /** Name of a Teams webhook (module teams); `null` when there is none. */
    webhookName?: (id: string) => Promise<string | null>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.templates = options.templates;
    this.audit = options.audit;
    this.locales = options.locales;
    this.orgName = options.orgName;
    this.baseUrl = options.appBaseUrl.replace(/\/+$/, '');
    this.webhookName = options.webhookName ?? (() => Promise.resolve(null));
    this.now = options.now ?? (() => new Date());
  }

  // --- rules ---

  async rules(): Promise<NotificationRule[]> {
    const rows = await this.repo.rules();
    const names = new Map<string, string | null>();
    for (const r of rows) {
      if (!r.recipientRef || names.has(r.recipientRef)) continue;
      names.set(
        r.recipientRef,
        r.recipientType === 'TEAMS_CHANNEL'
          ? await this.webhookName(r.recipientRef)
          : await this.repo.userName(r.recipientRef),
      );
    }
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      event: r.event as NotificationRule['event'],
      recipientType: r.recipientType as NotificationRule['recipientType'],
      recipientRef: r.recipientRef,
      recipientName: r.recipientRef ? (names.get(r.recipientRef) ?? null) : null,
      channel: r.channel as NotificationRule['channel'],
      isActive: r.isActive,
      sortOrder: r.sortOrder,
    }));
  }

  async createRule(
    input: z.infer<typeof notificationRuleInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    const data = await this.checkRule(input);
    const id = await this.repo.createRule(data);
    await this.record(actor, 'notify.rule_created', 'notificationRule', id, { ...data });
    return { id };
  }

  async updateRule(
    id: string,
    input: z.infer<typeof notificationRuleInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    if (!(await this.repo.findRule(id))) throw new NotFoundError();
    const data = await this.checkRule(input);
    await this.repo.updateRule(id, data);
    await this.record(actor, 'notify.rule_updated', 'notificationRule', id, { ...data });
  }

  async deleteRule(id: string, actor: AuditActor): Promise<void> {
    const row = await this.repo.findRule(id);
    if (!row) throw new NotFoundError();
    await this.repo.deleteRule(id, this.now());
    await this.record(actor, 'notify.rule_deleted', 'notificationRule', id, { name: row.name });
  }

  private async checkRule(input: z.infer<typeof notificationRuleInputSchema>): Promise<RuleData> {
    const ref = input.recipientRef;
    const known =
      ref === null ||
      (input.recipientType === 'TEAMS_CHANNEL'
        ? (await this.webhookName(ref)) !== null
        : (await this.repo.users([ref])).length > 0);
    if (!known) throw new UnknownReferenceError('recipientRef');
    return input;
  }

  // --- templates ---

  /** Every event × channel × available language, with the text in use. */
  async templateList(): Promise<NotificationTemplate[]> {
    const list: NotificationTemplate[] = [];
    for (const event of NOTIFY_EVENTS) {
      for (const channel of NOTIFY_CHANNELS) {
        for (const locale of this.locales()) {
          const custom = await this.repo.findTemplate(event, channel, locale);
          const template = custom
            ? { subject: custom.subject ?? '', body: custom.bodyHtml, updatedAt: custom.updatedAt }
            : await this.templates.find(event, channel, locale);
          list.push({
            event,
            channel,
            locale,
            subject: template.subject,
            body: template.body,
            isCustom: custom !== null,
            updatedAt: custom?.updatedAt.toISOString() ?? null,
          });
        }
      }
    }
    return list;
  }

  async saveTemplate(
    key: TemplateKey,
    input: z.infer<typeof notificationTemplateInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    this.checkLocale(key.locale);
    const body = key.channel === 'EMAIL' ? sanitizeRichText(input.body) : input.body;
    await this.repo.saveTemplate(key, { subject: input.subject, bodyHtml: body }, actor.id);
    await this.record(actor, 'notify.template_saved', 'notificationTemplate', null, { ...key });
  }

  /** Back to the built-in text. */
  async resetTemplate(key: TemplateKey, actor: AuditActor): Promise<void> {
    if (!(await this.repo.deleteTemplate(key))) throw new NotFoundError();
    await this.record(actor, 'notify.template_reset', 'notificationTemplate', null, { ...key });
  }

  async preview(
    input: z.infer<typeof notificationPreviewInputSchema>,
    adminName: string,
  ): Promise<{ subject: string; body: string }> {
    this.checkLocale(input.locale);
    const vars = sampleVars(adminName, await this.orgName(), this.baseUrl);
    const template = { subject: input.subject, body: input.body, updatedAt: null };
    if (input.channel !== 'EMAIL') {
      const { title, body } = this.templates.renderInApp(template, vars);
      return { subject: title, body };
    }
    const email = await this.templates.renderEmail(template, vars, input.locale);
    return { subject: email.subject, body: email.html };
  }

  private checkLocale(locale: string): void {
    if (!this.locales().includes(locale)) {
      throw new AppError(400, 'locale_unavailable', 'This language is not available');
    }
  }

  // --- delivery log ---

  async deliveries(filter: z.infer<typeof deliveryLogQuerySchema>): Promise<DeliveryLogEntry[]> {
    const rows = await this.repo.deliveries(filter);
    return rows.map((r) => ({
      id: r.id,
      channel: r.channel,
      recipient: r.recipient,
      event: r.event,
      status: r.status as DeliveryLogEntry['status'],
      attempts: r.attempts,
      error: r.error,
      sentAt: r.sentAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    }));
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string | null,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity,
      entityId,
      details,
    });
  }
}
