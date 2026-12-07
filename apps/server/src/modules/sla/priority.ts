import { BaseRepository } from '@itdesk/db';
import {
  IMPACT,
  URGENCY,
  type Impact,
  type Priority,
  type PriorityCell,
  type PriorityMatrix,
} from '@itdesk/shared';
import type { AuditActor, AuditService } from '../audit/service.ts';

/** Used only if a matrix cell is missing (the seed fills all nine). */
export const FALLBACK_PRIORITY: Priority = 'P4';

/** The impact × urgency matrix (`PriorityMatrix`). Only `modules/sla` uses it. */
export class PriorityRepository extends BaseRepository {
  async cells(): Promise<PriorityCell[]> {
    const rows = await this.db.priorityMatrix.findMany();
    return rows.map((r) => ({
      impact: r.impact as Impact,
      urgency: r.urgency as PriorityCell['urgency'],
      priority: r.priority as Priority,
    }));
  }

  async upsert(cells: readonly PriorityCell[]): Promise<void> {
    await this.transaction(async (tx) => {
      for (const { impact, urgency, priority } of cells) {
        const updated = await tx.priorityMatrix.updateMany({
          where: { impact, urgency },
          data: { priority },
        });
        if (updated.count === 0) {
          await tx.priorityMatrix.create({ data: { id: this.newId(), impact, urgency, priority } });
        }
      }
    });
  }
}

/** Priority from impact × urgency (docs/03-data-model.md §3); admin edits the matrix. */
export class PriorityService {
  private readonly repo: PriorityRepository;
  private readonly audit: AuditService;

  constructor(options: { repo: PriorityRepository; audit: AuditService }) {
    this.repo = options.repo;
    this.audit = options.audit;
  }

  /** All nine cells, impact-major in value-list order. */
  async matrix(): Promise<PriorityMatrix> {
    const stored = new Map((await this.repo.cells()).map((c) => [`${c.impact}:${c.urgency}`, c]));
    return {
      cells: IMPACT.flatMap((impact) =>
        URGENCY.map(
          (urgency) =>
            stored.get(`${impact}:${urgency}`) ?? { impact, urgency, priority: FALLBACK_PRIORITY },
        ),
      ),
    };
  }

  async priorityFor(impact: Impact, urgency: PriorityCell['urgency']): Promise<Priority> {
    const cell = (await this.repo.cells()).find(
      (c) => c.impact === impact && c.urgency === urgency,
    );
    return cell?.priority ?? FALLBACK_PRIORITY;
  }

  async setMatrix(input: PriorityMatrix, actor: AuditActor): Promise<PriorityMatrix> {
    const before = await this.matrix();
    const changed = input.cells.filter(
      (cell) =>
        before.cells.find((b) => b.impact === cell.impact && b.urgency === cell.urgency)
          ?.priority !== cell.priority,
    );
    if (changed.length > 0) {
      await this.repo.upsert(changed);
      await this.audit.record({
        action: 'servicedesk.priority_matrix.updated',
        actorId: actor.id,
        actorIp: actor.ip,
        entity: 'PriorityMatrix',
        details: { cells: changed },
      });
    }
    return this.matrix();
  }
}
