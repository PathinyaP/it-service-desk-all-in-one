import { BaseRepository, notDeleted } from '@itdesk/db';
import type { Category } from '@itdesk/shared';

export interface CategoryData {
  name: string;
  parentId: string | null;
  description: string | null;
  icon: string | null;
  defaultTeamId: string | null;
  sortOrder: number;
  isActive: boolean;
}

/** Ticket categories (3-level tree). Services and catalogue items come in M7. */
export class CatalogRepository extends BaseRepository {
  /** Tree order: parents before their children, siblings by sort order then name. */
  async listCategories(): Promise<Category[]> {
    const rows = await this.db.category.findMany({
      where: notDeleted,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        parentId: true,
        name: true,
        description: true,
        icon: true,
        defaultTeamId: true,
        sortOrder: true,
        isActive: true,
      },
    });
    const children = new Map<string | null, typeof rows>();
    const ids = new Set(rows.map((r) => r.id));
    for (const row of rows) {
      // A parent that was deleted leaves its children at the top (should not happen: in_use).
      const parent = row.parentId && ids.has(row.parentId) ? row.parentId : null;
      children.set(parent, [...(children.get(parent) ?? []), row]);
    }
    const out: Category[] = [];
    const walk = (parentId: string | null, depth: number) => {
      for (const row of children.get(parentId) ?? []) {
        out.push({ ...row, depth });
        walk(row.id, depth + 1);
      }
    };
    walk(null, 1);
    return out;
  }

  async createCategory(data: CategoryData): Promise<string> {
    const id = this.newId();
    await this.db.category.create({ data: { id, ...data } });
    return id;
  }

  async updateCategory(id: string, data: CategoryData): Promise<void> {
    await this.db.category.update({ where: { id }, data });
  }

  async deleteCategory(id: string, at: Date): Promise<void> {
    await this.db.category.update({ where: { id }, data: { deletedAt: at, isActive: false } });
  }

  /** Children, catalogue items or tickets refer to it. */
  async categoryInUse(id: string): Promise<boolean> {
    const [children, items, tickets] = await Promise.all([
      this.db.category.count({ where: { parentId: id, ...notDeleted } }),
      this.db.catalogItem.count({ where: { categoryId: id } }),
      this.db.ticket.count({ where: { categoryId: id } }),
    ]);
    return children + items + tickets > 0;
  }

  async activeTeamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }
}
