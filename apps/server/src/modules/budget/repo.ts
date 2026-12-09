import { BaseRepository, notDeleted } from '@itdesk/db';
import type { CostCategory, CostSpendType, Vendor } from '@itdesk/shared';

export type CategoryData = Omit<CostCategory, 'id'>;
export type VendorData = Omit<Vendor, 'id'>;

const categoryFields = {
  id: true,
  name: true,
  code: true,
  spendType: true,
  glCode: true,
  parentId: true,
  sortOrder: true,
  isActive: true,
} as const;

const vendorFields = {
  id: true,
  name: true,
  taxId: true,
  branch: true,
  contactName: true,
  contactEmail: true,
  contactPhone: true,
  address: true,
  notes: true,
  isActive: true,
} as const;

/** Cost categories and vendors. Only `modules/budget` uses it. */
export class BudgetRepository extends BaseRepository {
  // --- cost categories ---

  async listCategories(): Promise<CostCategory[]> {
    const rows = await this.db.costCategory.findMany({
      where: notDeleted,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: categoryFields,
    });
    return rows.map((r) => ({ ...r, spendType: r.spendType as CostSpendType }));
  }

  async findCategory(id: string): Promise<CostCategory | null> {
    const row = await this.db.costCategory.findFirst({
      where: { id, ...notDeleted },
      select: categoryFields,
    });
    return row ? { ...row, spendType: row.spendType as CostSpendType } : null;
  }

  /** Codes are unique in the table, so deleted categories keep theirs. */
  async categoryCodeTaken(code: string, exceptId?: string): Promise<boolean> {
    const count = await this.db.costCategory.count({
      where: { code, ...(exceptId ? { id: { not: exceptId } } : {}) },
    });
    return count > 0;
  }

  async categoryHasChildren(id: string): Promise<boolean> {
    return (await this.db.costCategory.count({ where: { parentId: id, ...notDeleted } })) > 0;
  }

  async createCategory(data: CategoryData): Promise<string> {
    const id = this.newId();
    await this.db.costCategory.create({ data: { id, ...data } });
    return id;
  }

  async updateCategory(id: string, data: CategoryData): Promise<void> {
    await this.db.costCategory.update({ where: { id }, data });
  }

  async deleteCategory(id: string, at: Date): Promise<void> {
    await this.db.costCategory.update({ where: { id }, data: { deletedAt: at } });
  }

  // --- vendors ---

  listVendors(): Promise<Vendor[]> {
    return this.db.vendor.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: vendorFields,
    });
  }

  findVendor(id: string): Promise<Vendor | null> {
    return this.db.vendor.findFirst({ where: { id, ...notDeleted }, select: vendorFields });
  }

  /** Other (not deleted) vendors with this name, case-insensitive. */
  async vendorNameTaken(name: string, exceptId?: string): Promise<boolean> {
    const rows = await this.db.vendor.findMany({
      where: { ...notDeleted, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { name: true },
    });
    return rows.some((r) => r.name.toLowerCase() === name.toLowerCase());
  }

  /** Assets still pointing at the vendor. */
  async vendorInUse(id: string): Promise<boolean> {
    return (await this.db.asset.count({ where: { vendorId: id, ...notDeleted } })) > 0;
  }

  async createVendor(data: VendorData): Promise<string> {
    const id = this.newId();
    await this.db.vendor.create({ data: { id, ...data } });
    return id;
  }

  async updateVendor(id: string, data: VendorData): Promise<void> {
    await this.db.vendor.update({ where: { id }, data });
  }

  async deleteVendor(id: string, at: Date): Promise<void> {
    await this.db.vendor.update({ where: { id }, data: { deletedAt: at } });
  }
}
