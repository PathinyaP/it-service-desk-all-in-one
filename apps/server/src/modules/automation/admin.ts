import type {
  AutomationRule,
  AutomationRun,
  automationRuleInputSchema,
  automationRunQuerySchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { NotFoundError, UnknownReferenceError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { AutomationRepository, RuleData } from './repo.ts';
import { parseRule } from './service.ts';

type RuleInput = z.infer<typeof automationRuleInputSchema>;
const RUN_LIMIT = 200;

/** Admin → Automation (FR-ADM-8): rules and the run log. Changes are audited. */
export class AutomationAdmin {
  private readonly repo: AutomationRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: AutomationRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  async rules(): Promise<AutomationRule[]> {
    const rules = (await this.repo.rules()).map(parseRule);
    const ids = rules.flatMap((r) =>
      r.actions.flatMap((a) => ('userId' in a && a.userId ? [a.userId] : [])),
    );
    const names = await this.repo.userNames([...new Set(ids)]);
    return rules.map((r) => ({
      ...r,
      userNames: Object.fromEntries(
        r.actions.flatMap((a) =>
          'userId' in a && a.userId && names.has(a.userId) ? [[a.userId, names.get(a.userId)]] : [],
        ),
      ) as Record<string, string>,
    }));
  }

  async create(input: RuleInput, actor: AuditActor): Promise<{ id: string }> {
    const data = await this.check(input);
    const id = await this.repo.createRule(data, actor.id);
    await this.record(actor, 'automation.rule_created', id, { ...input });
    return { id };
  }

  async update(id: string, input: RuleInput, actor: AuditActor): Promise<void> {
    if (!(await this.repo.findRule(id))) throw new NotFoundError();
    await this.repo.updateRule(id, await this.check(input));
    await this.record(actor, 'automation.rule_updated', id, { ...input });
  }

  async remove(id: string, actor: AuditActor): Promise<void> {
    const row = await this.repo.findRule(id);
    if (!row) throw new NotFoundError();
    await this.repo.deleteRule(id, this.now());
    await this.record(actor, 'automation.rule_deleted', id, { name: row.name });
  }

  async runs(query: z.infer<typeof automationRunQuerySchema>): Promise<AutomationRun[]> {
    const rows = await this.repo.runs(query.ruleId, RUN_LIMIT);
    return rows.map((r) => ({
      id: r.id,
      ruleId: r.ruleId,
      ruleName: r.ruleName,
      trigger: r.trigger,
      ticketId: r.ticketId,
      ticketNumber: r.ticketNumber,
      status: r.status as AutomationRun['status'],
      log: r.log ? (JSON.parse(r.log) as AutomationRun['log']) : [],
      startedAt: r.startedAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
    }));
  }

  /** Teams, categories and users the actions name must exist (400 `unknown_reference`). */
  private async check(input: RuleInput): Promise<RuleData> {
    for (const [i, action] of input.actions.entries()) {
      const ok =
        action.type === 'setTeam'
          ? await this.repo.teamExists(action.teamId)
          : action.type === 'setCategory'
            ? await this.repo.categoryExists(action.categoryId)
            : action.type === 'setAssignee' || action.type === 'addWatcher'
              ? await this.repo.userExists(action.userId)
              : action.type === 'notify' && action.userId
                ? await this.repo.userExists(action.userId)
                : true;
      if (!ok) throw new UnknownReferenceError(`actions.${String(i)}`);
    }
    return {
      name: input.name,
      trigger: input.trigger,
      conditions: JSON.stringify({ ...input.conditions, cron: input.cron }),
      actions: JSON.stringify(input.actions),
      isActive: input.isActive,
      sortOrder: input.sortOrder,
    };
  }

  private async record(
    actor: AuditActor,
    action: string,
    id: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    await this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'AutomationRule',
      entityId: id,
      details,
    });
  }
}
