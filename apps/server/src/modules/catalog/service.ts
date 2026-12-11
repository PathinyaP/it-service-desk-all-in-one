import { CATEGORY_MAX_DEPTH, type Category, type categoryInputSchema } from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { CatalogRepository } from './repo.ts';

type CategoryInput = z.infer<typeof categoryInputSchema>;

/** Ticket categories, at most three levels (FR-TKT-2, FR-ADM-4). Changes are audited. */
export class CategoryService {
  private readonly repo: CatalogRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: CatalogRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  list(): Promise<Category[]> {
    return this.repo.listCategories();
  }

  async create(input: CategoryInput, actor: AuditActor): Promise<{ id: string }> {
    await this.check(input, await this.repo.listCategories());
    const id = await this.repo.createCategory(input);
    await this.record(actor, 'servicedesk.category.created', id, { ...input });
    return { id };
  }

  async update(id: string, input: CategoryInput, actor: AuditActor): Promise<void> {
    const all = await this.repo.listCategories();
    const before = all.find((c) => c.id === id);
    if (!before) throw new NotFoundError();
    await this.check(input, all, before);
    await this.repo.updateCategory(id, input);
    const old = {
      name: before.name,
      parentId: before.parentId,
      description: before.description,
      icon: before.icon,
      defaultTeamId: before.defaultTeamId,
      sortOrder: before.sortOrder,
      isActive: before.isActive,
      identityCheckRequired: before.identityCheckRequired,
    };
    await this.record(actor, 'servicedesk.category.updated', id, changes(old, input));
  }

  async delete(id: string, actor: AuditActor): Promise<void> {
    const before = (await this.repo.listCategories()).find((c) => c.id === id);
    if (!before) throw new NotFoundError();
    if (await this.repo.categoryInUse(id)) {
      throw new ConflictError('in_use', 'Sub-categories or tickets use it; deactivate it instead');
    }
    await this.repo.deleteCategory(id, this.now());
    await this.record(actor, 'servicedesk.category.deleted', id, { name: before.name });
  }

  private async check(input: CategoryInput, all: readonly Category[], self?: Category) {
    const siblings = all.filter((c) => c.parentId === input.parentId && c.id !== self?.id);
    if (siblings.some((c) => c.name.toLowerCase() === input.name.toLowerCase())) {
      throw new ConflictError('name_taken', 'A category with this name exists at this level');
    }
    if (input.defaultTeamId && !(await this.repo.activeTeamExists(input.defaultTeamId))) {
      throw new UnknownReferenceError('defaultTeamId');
    }
    if (!input.parentId) return;
    const parent = all.find((c) => c.id === input.parentId);
    if (!parent) throw new UnknownReferenceError('parentId');
    // A category cannot move below itself or one of its own sub-categories.
    if (self && ancestors(all, parent.id).includes(self.id)) {
      throw new AppError(400, 'validation_error', 'A category cannot be its own parent', {
        issues: [{ path: 'parentId', message: 'Creates a cycle' }],
      });
    }
    const subtreeHeight = self ? height(all, self.id) : 1;
    if (parent.depth + subtreeHeight > CATEGORY_MAX_DEPTH) {
      throw new AppError(400, 'category_too_deep', 'Categories can be three levels deep');
    }
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Category',
      entityId,
      details,
    });
  }
}

/** `id` and its parents, nearest first. */
function ancestors(all: readonly Category[], id: string): string[] {
  const byId = new Map(all.map((c) => [c.id, c]));
  const chain: string[] = [];
  let current = byId.get(id);
  while (current && chain.length < 10) {
    chain.push(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return chain;
}

/** Levels in the subtree under `id`, itself included (a leaf is 1). */
function height(all: readonly Category[], id: string): number {
  const kids = all.filter((c) => c.parentId === id);
  return 1 + Math.max(0, ...kids.map((k) => height(all, k.id)));
}
