import { AsyncLocalStorage } from 'node:async_hooks';
import {
  automationActionSchema,
  automationConditionsSchema,
  parseCron,
  type AutomationAction,
  type AutomationConditions,
  type AutomationTrigger,
  type NotifyRecipient,
} from '@itdesk/shared';
import { z } from 'zod';
import type { EventBus } from '../../core/events/bus.ts';
import { AppError } from '../../core/errors.ts';
import { richTextToPlain } from '../../core/html.ts';
import type { JobRunner } from '../../core/jobs/runner.ts';
import type { Scheduler } from '../../core/jobs/scheduler.ts';
import '../sla/clocks.ts';
import '../tickets/events.ts';
import type { AutomationTicketAction } from '../tickets/service.ts';
import { conditionsMatch, cronMatches, zonedParts, type Facts } from './conditions.ts';
import type { AutomationRepository, RuleRow } from './repo.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'automation.schedule': Record<string, never>;
  }
}

/** Changes a ticket (module tickets). */
export interface AutomationTickets {
  automate(ticketId: string, action: AutomationTicketAction): Promise<void>;
}

/** Sends the `automation.notify` template (module notify). */
export interface AutomationNotifier {
  direct(
    ticketId: string,
    ruleName: string,
    target: {
      recipientType: NotifyRecipient;
      recipientRef: string | null;
      channel: 'IN_APP' | 'EMAIL';
    },
  ): Promise<void>;
}

/** A rule as the engine and admin use it (JSON columns parsed). */
export interface ParsedRule {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  cron: string | null;
  conditions: AutomationConditions;
  actions: AutomationAction[];
  isActive: boolean;
  sortOrder: number;
}

const storedConditions = automationConditionsSchema.extend({
  cron: z.string().nullable().default(null),
});

export function parseRule(row: RuleRow): ParsedRule {
  const { cron, ...conditions } = storedConditions.parse(JSON.parse(row.conditions));
  return {
    id: row.id,
    name: row.name,
    trigger: row.trigger as AutomationTrigger,
    cron,
    conditions,
    actions: z.array(automationActionSchema).parse(JSON.parse(row.actions)),
    isActive: row.isActive,
    sortOrder: row.sortOrder,
  };
}

interface LogEntry {
  action: string;
  ok: boolean;
  error?: string;
}

/** Scheduled rules look at this many open tickets per run (longest untouched first). */
const SCHEDULE_LIMIT = 500;
const HOUR = 3_600_000;

/**
 * Automation engine (docs/04-workflows.md §7, FR-ADM-8): a trigger → active rules in order →
 * conditions on the ticket → actions, each run logged (`AutomationRun`).
 *
 * Loop guard: the ids of the rules whose actions are running travel with the async call chain
 * (the bus awaits handlers, so the events an action causes are handled inside it). A rule in that
 * chain does not fire again on its own changes; when it would have matched, the run is logged
 * SKIPPED.
 */
export class AutomationEngine {
  private readonly repo: AutomationRepository;
  private readonly tickets: AutomationTickets;
  private readonly notify: AutomationNotifier;
  private readonly timeZone: () => Promise<string>;
  private readonly log: { error(obj: object, msg: string): void };
  private readonly now: () => Date;
  private readonly chain = new AsyncLocalStorage<readonly string[]>();
  /** Minute (epoch minutes) each scheduled rule last fired, so a minute never fires twice. */
  private readonly lastFired = new Map<string, number>();

  constructor(options: {
    repo: AutomationRepository;
    tickets: AutomationTickets;
    notify: AutomationNotifier;
    timeZone: () => Promise<string>;
    log: { error(obj: object, msg: string): void };
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.tickets = options.tickets;
    this.notify = options.notify;
    this.timeZone = options.timeZone;
    this.log = options.log;
    this.now = options.now ?? (() => new Date());
  }

  subscribe(bus: EventBus): void {
    bus.on('ticket.created', (e) => this.fire('ticket.created', e.ticketId));
    bus.on('ticket.changed', (e) => this.fire('ticket.updated', e.ticketId));
    bus.on('ticket.commented', (e) => this.fire('comment.added', e.ticketId, e.commentId));
    bus.on('sla.warning', (e) => this.fire('sla.warning', e.ticketId));
    bus.on('sla.breached', (e) => this.fire('sla.breached', e.ticketId));
  }

  register(jobs: JobRunner, scheduler: Scheduler): void {
    jobs.register('automation.schedule', () => this.scheduled());
    scheduler.every('automation.schedule', 60_000, {});
  }

  async fire(trigger: AutomationTrigger, ticketId: string, commentId?: string): Promise<void> {
    const rows = await this.repo.activeRules(trigger);
    for (const row of rows) await this.run(parseRule(row), ticketId, commentId ?? null);
  }

  /** Every minute: scheduled rules whose cron matches now, over open tickets. */
  async scheduled(): Promise<void> {
    const rows = await this.repo.activeRules('schedule');
    if (rows.length === 0) return;
    const now = this.now();
    const minute = Math.floor(now.getTime() / 60_000);
    const parts = zonedParts(now, await this.timeZone());
    for (const row of rows) {
      const rule = parseRule(row);
      const cron = rule.cron ? parseCron(rule.cron) : null;
      if (!cron || this.lastFired.get(rule.id) === minute || !cronMatches(cron, parts)) continue;
      this.lastFired.set(rule.id, minute);
      for (const ticketId of await this.repo.openTicketIds(SCHEDULE_LIMIT)) {
        await this.run(rule, ticketId, null);
      }
    }
  }

  /** Check one rule against one ticket and run its actions when it matches. */
  private async run(rule: ParsedRule, ticketId: string, commentId: string | null): Promise<void> {
    // Facts per rule: an earlier rule may have changed the ticket.
    const facts = await this.facts(ticketId, commentId);
    if (!facts || !conditionsMatch(rule.conditions, facts)) return;
    const startedAt = this.now();
    const chain = this.chain.getStore() ?? [];
    if (chain.includes(rule.id)) {
      await this.repo.logRun({
        ruleId: rule.id,
        trigger: rule.trigger,
        ticketId,
        status: 'SKIPPED',
        log: JSON.stringify([{ action: 'loopGuard', ok: false, error: 'Changed by this rule' }]),
        startedAt,
        finishedAt: startedAt,
      });
      return;
    }
    const entries = await this.chain.run([...chain, rule.id], () => this.actions(rule, ticketId));
    await this.repo.logRun({
      ruleId: rule.id,
      trigger: rule.trigger,
      ticketId,
      status: entries.every((e) => e.ok) ? 'DONE' : 'FAILED',
      log: JSON.stringify(entries),
      startedAt,
      finishedAt: this.now(),
    });
  }

  /** Each action on its own: one failing (a deleted team …) does not stop the rest. */
  private async actions(rule: ParsedRule, ticketId: string): Promise<LogEntry[]> {
    const entries: LogEntry[] = [];
    for (const action of rule.actions) {
      try {
        if (action.type === 'notify') {
          await this.notify.direct(ticketId, rule.name, {
            recipientType: action.recipient,
            recipientRef: action.userId,
            channel: action.channel,
          });
        } else {
          await this.tickets.automate(ticketId, action);
        }
        entries.push({ action: action.type, ok: true });
      } catch (error) {
        if (!(error instanceof AppError)) {
          this.log.error({ err: error, ruleId: rule.id, ticketId }, 'automation action failed');
        }
        const message = error instanceof AppError ? error.message : 'Unexpected error';
        entries.push({ action: action.type, ok: false, error: message });
      }
    }
    return entries;
  }

  private async facts(ticketId: string, commentId: string | null): Promise<Facts | null> {
    const row = await this.repo.facts(ticketId, commentId);
    if (!row) return null;
    const now = this.now();
    const text = [
      row.title,
      richTextToPlain(row.descriptionHtml),
      richTextToPlain(row.commentHtml ?? ''),
    ]
      .join('\n')
      .toLowerCase();
    return {
      type: row.type,
      priority: row.priority,
      impact: row.impact,
      urgency: row.urgency,
      statusCategory: row.statusCategory,
      source: row.source,
      teamId: row.teamId,
      categoryId: row.categoryId,
      serviceId: row.serviceId,
      assigneeId: row.assigneeId,
      requesterDepartmentId: row.requesterDepartmentId,
      requesterVip: row.requesterVip,
      text,
      hourOfDay: zonedParts(now, await this.timeZone()).hour,
      idleHours: Math.floor((now.getTime() - row.updatedAt.getTime()) / HOUR),
    };
  }
}
