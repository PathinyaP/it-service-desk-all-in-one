import type {
  StatusCategory,
  TicketStatus,
  statusCreateSchema,
  statusInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { ConflictError, NotFoundError, ValidationError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { TicketRepository } from './repo.ts';

/**
 * Named ticket statuses mapped to fixed categories (FR-TKT-3, docs/04-workflows.md §1).
 * Invariants: every category keeps at least one active status (the ticket service needs NEW, OPEN,
 * RESOLVED, CLOSED …), exactly one active NEW-category status is the default, and a status that
 * tickets use cannot change category (tickets keep the category denormalised for filters).
 */
export class StatusService {
  private readonly repo: TicketRepository;
  private readonly audit: AuditService;

  constructor(options: { repo: TicketRepository; audit: AuditService }) {
    this.repo = options.repo;
    this.audit = options.audit;
  }

  list(): Promise<TicketStatus[]> {
    return this.repo.listStatuses();
  }

  async create(
    input: z.infer<typeof statusCreateSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    if (await this.repo.statusKeyTaken(input.key)) {
      throw new ConflictError('name_taken', 'A status with this key exists');
    }
    checkDefault(input);
    const all = await this.repo.listStatuses();
    const id = await this.repo.createStatus({
      key: input.key,
      label: input.label,
      category: input.category,
      isActive: input.isActive,
      sortOrder: Math.max(0, ...all.map((s) => s.sortOrder)) + 10,
    });
    if (input.isDefault) await this.repo.setDefaultStatus(id);
    await this.record(actor, 'servicedesk.status.created', id, { ...input });
    return { id };
  }

  async update(
    id: string,
    input: z.infer<typeof statusInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    const all = await this.repo.listStatuses();
    const before = all.find((s) => s.id === id);
    if (!before) throw new NotFoundError();
    checkDefault(input);
    if (input.category !== before.category && (await this.repo.statusInUse(id))) {
      throw new ConflictError('in_use', 'Tickets use this status; its category cannot change');
    }
    if (before.isDefault && !input.isDefault) {
      throw new ConflictError('status_required', 'Make another status the default first');
    }
    const after = all.map((s) => (s.id === id ? { ...s, ...input } : s));
    assertCategoriesCovered(after);
    await this.repo.updateStatus(id, {
      label: input.label,
      category: input.category,
      isActive: input.isActive,
    });
    if (input.isDefault && !before.isDefault) await this.repo.setDefaultStatus(id);
    const { label, category, isActive, isDefault } = before;
    await this.record(
      actor,
      'servicedesk.status.updated',
      id,
      changes({ label, category, isActive, isDefault }, input),
    );
  }

  async reorder(ids: readonly string[], actor: AuditActor): Promise<void> {
    const all = await this.repo.listStatuses();
    const known = new Set(all.map((s) => s.id));
    if (
      ids.length !== known.size ||
      new Set(ids).size !== ids.length ||
      ids.some((i) => !known.has(i))
    ) {
      throw new ValidationError([{ path: 'ids', message: 'List every status exactly once' }]);
    }
    await this.repo.reorderStatuses(ids);
    await this.record(actor, 'servicedesk.status.reordered', null, { ids });
  }

  async delete(id: string, actor: AuditActor): Promise<void> {
    const all = await this.repo.listStatuses();
    const before = all.find((s) => s.id === id);
    if (!before) throw new NotFoundError();
    if (await this.repo.statusInUse(id)) {
      throw new ConflictError('in_use', 'Tickets use this status; deactivate it instead');
    }
    if (before.isDefault) {
      throw new ConflictError('status_required', 'Make another status the default first');
    }
    assertCategoriesCovered(all.filter((s) => s.id !== id));
    await this.repo.deleteStatus(id);
    await this.record(actor, 'servicedesk.status.deleted', id, { key: before.key });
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
      entity: 'Status',
      entityId,
      details,
    });
  }
}

function checkDefault(input: { isDefault: boolean; isActive: boolean; category: StatusCategory }) {
  if (input.isDefault && (input.category !== 'NEW' || !input.isActive)) {
    throw new ValidationError([
      { path: 'isDefault', message: 'The default status must be an active NEW-category status' },
    ]);
  }
}

/** Each category must keep an active status, or tickets could not move there. */
function assertCategoriesCovered(statuses: readonly TicketStatus[]): void {
  const covered = new Set(statuses.filter((s) => s.isActive).map((s) => s.category));
  const categories: readonly StatusCategory[] = [
    'NEW',
    'OPEN',
    'PENDING',
    'RESOLVED',
    'CLOSED',
    'CANCELLED',
  ];
  const missing = categories.filter((c) => !covered.has(c));
  if (missing.length > 0) {
    throw new ConflictError(
      'status_required',
      `Each category needs an active status (missing: ${missing.join(', ')})`,
    );
  }
}
