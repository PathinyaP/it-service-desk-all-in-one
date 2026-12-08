import { BaseRepository } from '@itdesk/db';
import type { SlaClockView, SlaMetric, SlaPolicy } from '@itdesk/shared';
import type { EventBus } from '../../core/events/bus.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { SlaFacts } from '../tickets/repo.ts';
import type { SlaClockLookup, SlaEscalation } from '../tickets/service.ts';
import type { CalendarService } from './calendars.ts';
import { matchPolicy, type PolicyService } from './policies.ts';
import { addBusinessMinutes, businessMinutesBetween, type CalendarSpec } from './time.ts';

/** Facts other modules react to (notifications M10). */
export interface SlaStageEvent {
  ticketId: string;
  metric: SlaMetric;
  dueAt: Date;
}

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    'sla.warning': SlaStageEvent;
    'sla.breached': SlaStageEvent;
  }
}

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'sla.check': Record<string, never>;
  }
}

export interface ClockRow {
  id: string;
  ticketId: string;
  policyId: string;
  metric: SlaMetric;
  targetMinutes: number;
  startedAt: Date;
  pausedAt: Date | null;
  pausedMinutes: number;
  dueAt: Date;
  stoppedAt: Date | null;
  breached: boolean;
  warnedAt: Date | null;
}

type ClockChange = Partial<
  Pick<
    ClockRow,
    'targetMinutes' | 'pausedAt' | 'pausedMinutes' | 'dueAt' | 'stoppedAt' | 'breached' | 'warnedAt'
  >
>;

export class ClockRepository extends BaseRepository {
  async forTickets(ticketIds: readonly string[]): Promise<ClockRow[]> {
    if (ticketIds.length === 0) return [];
    const rows = await this.db.slaClock.findMany({
      where: { ticketId: { in: [...ticketIds] } },
      orderBy: { metric: 'asc' },
    });
    return rows as ClockRow[];
  }

  async create(clock: Omit<ClockRow, 'id'>): Promise<void> {
    await this.db.slaClock.create({ data: { id: this.newId(), ...clock } });
  }

  async update(id: string, change: ClockChange): Promise<void> {
    await this.db.slaClock.update({ where: { id }, data: change });
  }

  /** Running, not paused, not yet breached: what the check job looks at. */
  async running(): Promise<ClockRow[]> {
    const rows = await this.db.slaClock.findMany({
      where: { stoppedAt: null, pausedAt: null, breached: false },
    });
    return rows as ClockRow[];
  }

  /** Set a stage once; false when another run got there first. */
  async markStage(id: string, stage: 'warning' | 'breach', at: Date): Promise<boolean> {
    const { count } =
      stage === 'warning'
        ? await this.db.slaClock.updateMany({
            where: { id, warnedAt: null },
            data: { warnedAt: at },
          })
        : await this.db.slaClock.updateMany({
            where: { id, breached: false },
            data: { breached: true },
          });
    return count > 0;
  }
}

/** Ticket side of the engine; `TicketService` implements it. */
export interface SlaTickets {
  slaFacts(id: string): Promise<SlaFacts | null>;
  escalate(id: string, escalation: SlaEscalation): Promise<void>;
}

/** Clocks shown on tickets; built before the ticket service, which reads through it. */
export class SlaClockReader implements SlaClockLookup {
  private readonly repo: ClockRepository;

  constructor(repo: ClockRepository) {
    this.repo = repo;
  }

  async clocksFor(ticketIds: readonly string[]): Promise<Map<string, SlaClockView[]>> {
    const out = new Map<string, SlaClockView[]>();
    for (const c of await this.repo.forTickets(ticketIds)) {
      out.set(c.ticketId, [
        ...(out.get(c.ticketId) ?? []),
        {
          metric: c.metric,
          dueAt: c.dueAt.toISOString(),
          stoppedAt: c.stoppedAt?.toISOString() ?? null,
          pausedAt: c.pausedAt?.toISOString() ?? null,
          warned: c.warnedAt !== null,
          breached: c.breached,
        },
      ]);
    }
    return out;
  }
}

const METRICS: readonly SlaMetric[] = ['FIRST_RESPONSE', 'RESOLUTION'];
const DONE = new Set(['RESOLVED', 'CLOSED', 'CANCELLED']);

/**
 * SLA clocks (docs/04-workflows.md §4). `sync` brings a ticket's clocks in line with the ticket
 * after every ticket event (start, stop on response/resolution, pause in PENDING, resume, reopen,
 * priority change); `check` is the one-minute job that warns, breaches and escalates.
 * Time spent paused (or resolved before a reopen) is added to `pausedMinutes` in business minutes,
 * so `dueAt = startedAt + targetMinutes + pausedMinutes` on the policy's calendar.
 */
export class SlaEngine {
  private readonly repo: ClockRepository;
  private readonly policies: PolicyService;
  private readonly calendars: CalendarService;
  private readonly tickets: SlaTickets;
  private readonly settings: SettingsService;
  private readonly bus: EventBus;
  private readonly now: () => Date;

  constructor(options: {
    repo: ClockRepository;
    policies: PolicyService;
    calendars: CalendarService;
    tickets: SlaTickets;
    settings: SettingsService;
    bus: EventBus;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.policies = options.policies;
    this.calendars = options.calendars;
    this.tickets = options.tickets;
    this.settings = options.settings;
    this.bus = options.bus;
    this.now = options.now ?? (() => new Date());
  }

  /** Follow ticket events. */
  subscribe(): void {
    this.bus.on('ticket.created', (e) => this.sync(e.ticketId));
    this.bus.on('ticket.changed', (e) => this.sync(e.ticketId));
    // A desk reply sets the first response without a history event.
    this.bus.on('ticket.commented', (e) => this.sync(e.ticketId));
  }

  async sync(ticketId: string): Promise<void> {
    const facts = await this.tickets.slaFacts(ticketId);
    if (!facts) return;
    const now = this.now();
    const policies = await this.policies.list();
    let clocks = await this.repo.forTickets([ticketId]);
    if (clocks.length === 0) {
      if (DONE.has(facts.statusCategory)) return;
      const policy = matchPolicy(policies, facts);
      if (!policy) return;
      await this.start(policy, facts);
      clocks = await this.repo.forTickets([ticketId]);
    }
    const recalc = await this.settings.get('sla.recalcOnPriorityChange');
    const specs = new Map<string, CalendarSpec>();
    for (const clock of clocks) {
      const policy = policies.find((p) => p.id === clock.policyId);
      // A deleted policy (or calendar) leaves its clocks as they are.
      if (!policy) continue;
      const cal = specs.get(policy.calendarId) ?? (await this.calendars.spec(policy.calendarId));
      specs.set(policy.calendarId, cal);
      const change = nextState(clock, facts, policy, cal, now, recalc);
      if (change) await this.repo.update(clock.id, change);
    }
  }

  /** The one-minute job: warning at `warnPercent`, breach at the due time, then the actions. */
  async check(): Promise<void> {
    const now = this.now();
    const policies = await this.policies.list();
    const specs = new Map<string, CalendarSpec>();
    for (const clock of await this.repo.running()) {
      const policy = policies.find((p) => p.id === clock.policyId);
      if (!policy) continue;
      if (now >= clock.dueAt) {
        if (await this.repo.markStage(clock.id, 'breach', now)) {
          await this.fire(clock, policy, 'breach');
        }
        continue;
      }
      if (clock.warnedAt) continue;
      const cal = specs.get(policy.calendarId) ?? (await this.calendars.spec(policy.calendarId));
      specs.set(policy.calendarId, cal);
      // shortcut: the warn share comes from the target with the clock's metric and minutes (the
      // clock does not store it); a clock without such a target warns at 75 %.
      const percent =
        policy.targets.find(
          (t) => t.metric === clock.metric && t.targetMinutes === clock.targetMinutes,
        )?.warnPercent ?? 75;
      const elapsed = businessMinutesBetween(clock.startedAt, now, cal) - clock.pausedMinutes;
      if (elapsed * 100 >= clock.targetMinutes * percent) {
        if (await this.repo.markStage(clock.id, 'warning', now)) {
          await this.fire(clock, policy, 'warning');
        }
      }
    }
  }

  private async start(policy: SlaPolicy, facts: SlaFacts): Promise<void> {
    const cal = await this.calendars.spec(policy.calendarId);
    for (const metric of METRICS) {
      const target = policy.targets.find(
        (t) => t.metric === metric && t.priority === facts.priority,
      );
      if (!target) continue;
      await this.repo.create({
        ticketId: facts.id,
        policyId: policy.id,
        metric,
        targetMinutes: target.targetMinutes,
        startedAt: facts.createdAt,
        pausedAt: null,
        pausedMinutes: 0,
        dueAt: addBusinessMinutes(facts.createdAt, target.targetMinutes, cal),
        stoppedAt: null,
        breached: false,
        warnedAt: null,
      });
    }
  }

  private async fire(clock: ClockRow, policy: SlaPolicy, stage: 'warning' | 'breach') {
    const actions = policy.escalations[stage];
    await this.tickets.escalate(clock.ticketId, {
      kind: stage === 'warning' ? 'SLA_WARNING' : 'SLA_BREACHED',
      metric: clock.metric,
      ...actions,
    });
    await this.bus.emit(stage === 'warning' ? 'sla.warning' : 'sla.breached', {
      ticketId: clock.ticketId,
      metric: clock.metric,
      dueAt: clock.dueAt,
    });
  }
}

/** What has to change on one clock so it matches the ticket now; `null` when nothing. Pure. */
export function nextState(
  clock: ClockRow,
  facts: SlaFacts,
  policy: SlaPolicy,
  cal: CalendarSpec,
  now: Date,
  recalcOnPriorityChange: boolean,
): ClockChange | null {
  const done = DONE.has(facts.statusCategory);
  const stopAt =
    clock.metric === 'FIRST_RESPONSE'
      ? facts.firstRespondedAt
      : done
        ? (facts.resolvedAt ?? now)
        : null;
  const due = (target: number, paused: number) =>
    addBusinessMinutes(clock.startedAt, target + paused, cal);

  if (clock.stoppedAt === null && stopAt) {
    // Paused time up to the stop does not count against the target.
    const pausedMinutes =
      clock.pausedAt === null
        ? clock.pausedMinutes
        : clock.pausedMinutes + businessMinutesBetween(clock.pausedAt, stopAt, cal);
    return {
      stoppedAt: stopAt,
      pausedAt: null,
      pausedMinutes,
      breached: clock.breached || stopAt > due(clock.targetMinutes, pausedMinutes),
    };
  }
  if (clock.stoppedAt !== null) {
    // Reopened: the resolution clock runs again; time while resolved counts as paused.
    if (clock.metric !== 'RESOLUTION' || done) return null;
    const pausedMinutes = clock.pausedMinutes + businessMinutesBetween(clock.stoppedAt, now, cal);
    return { stoppedAt: null, pausedMinutes, dueAt: due(clock.targetMinutes, pausedMinutes) };
  }

  const change: ClockChange = {};
  let { pausedMinutes, targetMinutes } = clock;
  if (facts.statusCategory === 'PENDING' && clock.pausedAt === null) change.pausedAt = now;
  if (facts.statusCategory !== 'PENDING' && clock.pausedAt !== null) {
    pausedMinutes += businessMinutesBetween(clock.pausedAt, now, cal);
    change.pausedAt = null;
    change.pausedMinutes = pausedMinutes;
  }
  const target = policy.targets.find(
    (t) => t.metric === clock.metric && t.priority === facts.priority,
  );
  if (recalcOnPriorityChange && target && target.targetMinutes !== targetMinutes) {
    targetMinutes = target.targetMinutes;
    change.targetMinutes = targetMinutes;
  }
  if (change.pausedMinutes !== undefined || change.targetMinutes !== undefined) {
    change.dueAt = due(targetMinutes, pausedMinutes);
    // A later due time earns a new warning; a breach stays on record.
    if (clock.warnedAt && change.dueAt > clock.dueAt && !clock.breached) change.warnedAt = null;
  }
  return Object.keys(change).length > 0 ? change : null;
}
