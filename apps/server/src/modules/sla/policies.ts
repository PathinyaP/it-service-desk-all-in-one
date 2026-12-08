import { BaseRepository, notDeleted, toJsonText } from '@itdesk/db';
import {
  slaConditionsSchema,
  slaEscalationsSchema,
  type Priority,
  type SlaConditions,
  type SlaMetric,
  type SlaPolicy,
  type slaPolicyInputSchema,
  type TicketType,
} from '@itdesk/shared';
import type { z } from 'zod';
import { ConflictError, NotFoundError, UnknownReferenceError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';

type PolicyInput = z.infer<typeof slaPolicyInputSchema>;

export class PolicyRepository extends BaseRepository {
  /** In evaluation order. */
  async list(): Promise<SlaPolicy[]> {
    const rows = await this.db.slaPolicy.findMany({
      where: notDeleted,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { targets: true },
    });
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      sortOrder: r.sortOrder,
      calendarId: r.calendarId,
      isActive: r.isActive,
      conditions: slaConditionsSchema.parse(JSON.parse(r.conditions)),
      escalations: slaEscalationsSchema.parse(JSON.parse(r.escalations)),
      targets: r.targets.map((t) => ({
        priority: t.priority as Priority,
        metric: t.metric as SlaMetric,
        targetMinutes: t.targetMinutes,
        warnPercent: t.warnPercent,
      })),
    }));
  }

  async save(id: string | null, input: PolicyInput, sortOrder: number): Promise<string> {
    const policyId = id ?? this.newId();
    const data = {
      name: input.name,
      calendarId: input.calendarId,
      isActive: input.isActive,
      conditions: toJsonText(input.conditions),
      escalations: toJsonText(input.escalations),
    };
    await this.transaction(async (tx) => {
      if (id) {
        await tx.slaPolicy.update({ where: { id }, data });
        await tx.slaTarget.deleteMany({ where: { policyId: id } });
      } else {
        await tx.slaPolicy.create({ data: { id: policyId, sortOrder, ...data } });
      }
      for (const target of input.targets) {
        await tx.slaTarget.create({ data: { id: this.newId(), policyId, ...target } });
      }
    });
    return policyId;
  }

  async reorder(ids: readonly string[]): Promise<void> {
    await this.transaction(async (tx) => {
      for (const [index, id] of ids.entries()) {
        await tx.slaPolicy.update({ where: { id }, data: { sortOrder: (index + 1) * 10 } });
      }
    });
  }

  async delete(id: string, at: Date): Promise<void> {
    await this.db.slaPolicy.update({ where: { id }, data: { deletedAt: at, isActive: false } });
  }

  async calendarExists(id: string): Promise<boolean> {
    return (await this.db.businessCalendar.count({ where: { id, ...notDeleted } })) > 0;
  }

  async activeTeamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }
}

/** Ticket fields that policy conditions look at. */
export interface PolicyFacts {
  type: TicketType;
  priority: Priority;
  categoryId: string | null;
  serviceId: string | null;
  locationId: string | null;
  requesterIsVip: boolean;
}

/** A ticket matches when every non-empty condition list contains its value. */
export function matchesConditions(c: SlaConditions, t: PolicyFacts): boolean {
  const has = <T>(list: readonly T[], value: T | null) =>
    list.length === 0 || (value !== null && list.includes(value));
  return (
    has(c.types, t.type) &&
    has(c.priorities, t.priority) &&
    has(c.categoryIds, t.categoryId) &&
    has(c.serviceIds, t.serviceId) &&
    has(c.locationIds, t.locationId) &&
    (!c.vipOnly || t.requesterIsVip)
  );
}

/** First active policy that matches (docs/04-workflows.md §4). */
export function matchPolicy(policies: readonly SlaPolicy[], facts: PolicyFacts): SlaPolicy | null {
  return policies.find((p) => p.isActive && matchesConditions(p.conditions, facts)) ?? null;
}

/** SLA policies and their targets (FR-SLA-2, FR-ADM-5). Changes are audited. */
export class PolicyService {
  private readonly repo: PolicyRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: PolicyRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  list(): Promise<SlaPolicy[]> {
    return this.repo.list();
  }

  async create(input: PolicyInput, actor: AuditActor): Promise<{ id: string }> {
    const all = await this.repo.list();
    await this.check(input, all);
    const sortOrder = Math.max(0, ...all.map((p) => p.sortOrder)) + 10;
    const id = await this.repo.save(null, input, sortOrder);
    await this.record(actor, 'sla.policy.created', id, { ...input });
    return { id };
  }

  async update(id: string, input: PolicyInput, actor: AuditActor): Promise<void> {
    const all = await this.repo.list();
    const before = all.find((p) => p.id === id);
    if (!before) throw new NotFoundError();
    await this.check(input, all, id);
    await this.repo.save(id, input, before.sortOrder);
    const { name, calendarId, isActive, conditions, targets, escalations } = before;
    await this.record(
      actor,
      'sla.policy.updated',
      id,
      changes({ name, calendarId, isActive, conditions, targets, escalations }, input),
    );
  }

  /** Running clocks keep their due times; new tickets use the remaining policies. */
  async delete(id: string, actor: AuditActor): Promise<void> {
    const before = (await this.repo.list()).find((p) => p.id === id);
    if (!before) throw new NotFoundError();
    await this.repo.delete(id, this.now());
    await this.record(actor, 'sla.policy.deleted', id, { name: before.name });
  }

  async reorder(ids: readonly string[], actor: AuditActor): Promise<void> {
    const all = await this.repo.list();
    if (ids.length !== all.length || !all.every((p) => ids.includes(p.id))) {
      throw new UnknownReferenceError('ids');
    }
    await this.repo.reorder(ids);
    await this.record(actor, 'sla.policy.reordered', null, { ids });
  }

  private async check(input: PolicyInput, all: readonly SlaPolicy[], self?: string) {
    if (all.some((p) => p.id !== self && p.name.toLowerCase() === input.name.toLowerCase())) {
      throw new ConflictError('name_taken', 'A policy with this name exists');
    }
    if (!(await this.repo.calendarExists(input.calendarId))) {
      throw new UnknownReferenceError('calendarId');
    }
    for (const stage of [input.escalations.warning, input.escalations.breach]) {
      if (stage.reassignTeamId && !(await this.repo.activeTeamExists(stage.reassignTeamId))) {
        throw new UnknownReferenceError('escalations.reassignTeamId');
      }
    }
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string | null,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'SlaPolicy',
      entityId,
      details,
    });
  }
}
