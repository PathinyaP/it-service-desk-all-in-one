import type {
  CostCategory,
  costCategoryInputSchema,
  Vendor,
  vendorInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { BudgetRepository } from './repo.ts';

type CategoryInput = z.infer<typeof costCategoryInputSchema>;
type VendorInput = z.infer<typeof vendorInputSchema>;

/** Cost categories and vendors (docs/12-it-budget.md §1–2). Every change is audited. */
export class BudgetService {
  private readonly repo: BudgetRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: BudgetRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  // --- cost categories ---

  listCategories(): Promise<CostCategory[]> {
    return this.repo.listCategories();
  }

  async createCategory(input: CategoryInput, actor: AuditActor): Promise<{ id: string }> {
    await this.checkCategory(input);
    const id = await this.repo.createCategory(input);
    await this.record(actor, 'budget.category.created', 'CostCategory', id, { ...input });
    return { id };
  }

  async updateCategory(id: string, input: CategoryInput, actor: AuditActor): Promise<void> {
    const before = await this.repo.findCategory(id);
    if (!before) throw new NotFoundError();
    await this.checkCategory(input, id);
    await this.repo.updateCategory(id, input);
    await this.record(actor, 'budget.category.updated', 'CostCategory', id, changes(before, input));
  }

  /** Budget lines and expenses (later tasks) will also keep a category in use. */
  async deleteCategory(id: string, actor: AuditActor): Promise<void> {
    const before = await this.repo.findCategory(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.categoryHasChildren(id)) {
      throw new ConflictError('in_use', 'The category still has sub-categories');
    }
    await this.repo.deleteCategory(id, this.now());
    await this.record(actor, 'budget.category.deleted', 'CostCategory', id, { code: before.code });
  }

  private async checkCategory(input: CategoryInput, id?: string): Promise<void> {
    if (await this.repo.categoryCodeTaken(input.code, id)) {
      throw new ConflictError('name_taken', 'A cost category with this code exists');
    }
    if (!input.parentId) return;
    const parent = await this.repo.findCategory(input.parentId);
    if (!parent) throw new UnknownReferenceError('parentId');
    // One level only: a sub-category's parent is a top category, and a parent stays on top.
    if (
      parent.parentId !== null ||
      parent.id === id ||
      (id !== undefined && (await this.repo.categoryHasChildren(id)))
    ) {
      throw new AppError(400, 'validation_error', 'Cost categories have one level only', {
        issues: [{ path: 'parentId', message: 'One level only' }],
      });
    }
  }

  // --- vendors ---

  listVendors(): Promise<Vendor[]> {
    return this.repo.listVendors();
  }

  async createVendor(input: VendorInput, actor: AuditActor): Promise<{ id: string }> {
    if (await this.repo.vendorNameTaken(input.name)) {
      throw new ConflictError('name_taken', 'A vendor with this name exists');
    }
    const id = await this.repo.createVendor(input);
    await this.record(actor, 'budget.vendor.created', 'Vendor', id, { ...input });
    return { id };
  }

  async updateVendor(id: string, input: VendorInput, actor: AuditActor): Promise<void> {
    const before = await this.repo.findVendor(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.vendorNameTaken(input.name, id)) {
      throw new ConflictError('name_taken', 'A vendor with this name exists');
    }
    await this.repo.updateVendor(id, input);
    await this.record(actor, 'budget.vendor.updated', 'Vendor', id, changes(before, input));
  }

  /** A vendor still linked to assets is refused; set it inactive instead. */
  async deleteVendor(id: string, actor: AuditActor): Promise<void> {
    const before = await this.repo.findVendor(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.vendorInUse(id)) {
      throw new ConflictError('in_use', 'Assets still point at this vendor');
    }
    await this.repo.deleteVendor(id, this.now());
    await this.record(actor, 'budget.vendor.deleted', 'Vendor', id, { name: before.name });
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string,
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
