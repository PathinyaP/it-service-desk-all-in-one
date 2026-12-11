import { BaseRepository, notDeleted, parseJsonText, toJsonText } from '@itdesk/db';
import {
  formLabelsSchema,
  formSchemaSchema,
  type CatalogItem,
  type Category,
  type ContentTranslation,
  type FormLabels,
  type FormSchema,
  type ItemTranslation,
  type CatalogSystem,
  type Person,
  type Service,
  type V1TicketType,
} from '@itdesk/shared';

export interface CategoryData {
  name: string;
  parentId: string | null;
  description: string | null;
  icon: string | null;
  defaultTeamId: string | null;
  sortOrder: number;
  isActive: boolean;
  identityCheckRequired: boolean;
}

export type ServiceData = Omit<Service, 'id'>;
export type ItemData = Omit<CatalogItem, 'id'>;

const serviceSelect = {
  id: true,
  name: true,
  description: true,
  ownerTeamId: true,
  sortOrder: true,
  isActive: true,
} as const;

const itemSelect = {
  id: true,
  serviceId: true,
  categoryId: true,
  name: true,
  description: true,
  icon: true,
  ticketType: true,
  formSchema: true,
  defaultTeamId: true,
  approvalChainId: true,
  costCategoryId: true,
  defaultEstimatedCost: true,
  budgetCheck: true,
  sortOrder: true,
  isActive: true,
} as const;

const SERVICE = 'Service';
const order = [{ sortOrder: 'asc' }, { name: 'asc' }] as const;

/** Ticket categories (3-level tree), services, catalogue items and their translations. */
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
        identityCheckRequired: true,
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

  // --- services ---

  listServices(): Promise<Service[]> {
    return this.db.service.findMany({
      where: notDeleted,
      orderBy: [...order],
      select: serviceSelect,
    });
  }

  findService(id: string): Promise<Service | null> {
    return this.db.service.findFirst({ where: { id, ...notDeleted }, select: serviceSelect });
  }

  async createService(data: ServiceData): Promise<string> {
    const id = this.newId();
    await this.db.service.create({ data: { id, ...data } });
    return id;
  }

  async updateService(id: string, data: ServiceData): Promise<void> {
    await this.db.service.update({ where: { id }, data });
  }

  async deleteService(id: string, at: Date): Promise<void> {
    await this.db.service.update({ where: { id }, data: { deletedAt: at, isActive: false } });
  }

  /** Catalogue items or tickets refer to it. */
  async serviceInUse(id: string): Promise<boolean> {
    const [items, tickets] = await Promise.all([
      this.db.catalogItem.count({ where: { serviceId: id, ...notDeleted } }),
      this.db.ticket.count({ where: { serviceId: id } }),
    ]);
    return items + tickets > 0;
  }

  async serviceTranslations(id: string): Promise<ContentTranslation[]> {
    const rows = await this.db.translation.findMany({
      where: { entity: SERVICE, entityId: id },
      select: { locale: true, field: true, value: true },
      orderBy: { locale: 'asc' },
    });
    const byLocale = new Map<string, ContentTranslation>();
    for (const row of rows) {
      const entry = byLocale.get(row.locale) ?? { locale: row.locale, name: '', description: null };
      if (row.field === 'name') entry.name = row.value;
      if (row.field === 'description') entry.description = row.value;
      byLocale.set(row.locale, entry);
    }
    return [...byLocale.values()].filter((t) => t.name !== '');
  }

  async setServiceTranslation(
    id: string,
    locale: string,
    text: { name: string; description: string | null },
  ): Promise<void> {
    await this.transaction(async (tx) => {
      for (const field of ['name', 'description'] as const) {
        const value = text[field];
        const key = { entity: SERVICE, entityId: id, field, locale };
        if (value === null) {
          await tx.translation.deleteMany({ where: key });
        } else {
          await tx.translation.upsert({
            where: { entity_entityId_field_locale: key },
            create: { id: this.newId(), ...key, value },
            update: { value },
          });
        }
      }
    });
  }

  async deleteServiceTranslation(id: string, locale: string): Promise<void> {
    await this.db.translation.deleteMany({ where: { entity: SERVICE, entityId: id, locale } });
  }

  // --- catalogue items ---

  async listItems(): Promise<CatalogItem[]> {
    const rows = await this.db.catalogItem.findMany({
      where: notDeleted,
      orderBy: [...order],
      select: itemSelect,
    });
    return rows.map(toItem);
  }

  async findItem(id: string): Promise<CatalogItem | null> {
    const row = await this.db.catalogItem.findFirst({
      where: { id, ...notDeleted },
      select: itemSelect,
    });
    return row ? toItem(row) : null;
  }

  async createItem(data: ItemData): Promise<string> {
    const id = this.newId();
    await this.db.catalogItem.create({ data: { id, ...itemColumns(data) } });
    return id;
  }

  async updateItem(id: string, data: ItemData): Promise<void> {
    await this.db.catalogItem.update({ where: { id }, data: itemColumns(data) });
  }

  async deleteItem(id: string, at: Date): Promise<void> {
    await this.db.catalogItem.update({ where: { id }, data: { deletedAt: at, isActive: false } });
  }

  async itemTranslations(id: string): Promise<ItemTranslation[]> {
    const rows = await this.db.catalogItemTranslation.findMany({
      where: { catalogItemId: id },
      select: { locale: true, name: true, description: true, formLabels: true },
      orderBy: { locale: 'asc' },
    });
    return rows.map((row) => ({ ...row, formLabels: labelsOf(row.formLabels) ?? {} }));
  }

  /** One locale's text for the given items (portal). */
  async itemTranslationsIn(
    ids: readonly string[],
    locale: string,
  ): Promise<
    Map<string, { name: string; description: string | null; formLabels: FormLabels | null }>
  > {
    const rows = await this.db.catalogItemTranslation.findMany({
      where: { catalogItemId: { in: [...ids] }, locale },
      select: { catalogItemId: true, name: true, description: true, formLabels: true },
    });
    return new Map(
      rows.map((row) => [
        row.catalogItemId,
        { name: row.name, description: row.description, formLabels: labelsOf(row.formLabels) },
      ]),
    );
  }

  /** One locale's service names (portal). */
  async serviceTranslationsIn(locale: string): Promise<Map<string, Map<string, string>>> {
    const rows = await this.db.translation.findMany({
      where: { entity: SERVICE, locale },
      select: { entityId: true, field: true, value: true },
    });
    const out = new Map<string, Map<string, string>>();
    for (const row of rows) {
      out.set(
        row.entityId,
        (out.get(row.entityId) ?? new Map<string, string>()).set(row.field, row.value),
      );
    }
    return out;
  }

  async setItemTranslation(id: string, locale: string, text: Omit<ItemTranslation, 'locale'>) {
    const data = {
      name: text.name,
      description: text.description,
      formLabels: toJsonText(text.formLabels),
    };
    await this.db.catalogItemTranslation.upsert({
      where: { catalogItemId_locale: { catalogItemId: id, locale } },
      create: { id: this.newId(), catalogItemId: id, locale, ...data },
      update: data,
    });
  }

  async deleteItemTranslation(id: string, locale: string): Promise<void> {
    await this.db.catalogItemTranslation.deleteMany({ where: { catalogItemId: id, locale } });
  }

  // --- lookups ---

  async costCategoryExists(id: string): Promise<boolean> {
    return (await this.db.costCategory.count({ where: { id, ...notDeleted } })) > 0;
  }

  async activeChainExists(id: string): Promise<boolean> {
    return (
      (await this.db.approvalChain.count({ where: { id, isActive: true, ...notDeleted } })) > 0
    );
  }

  async categoryExists(id: string): Promise<boolean> {
    return (await this.db.category.count({ where: { id, ...notDeleted } })) > 0;
  }

  /** Active users by name or email, for the form's user picker (no email in the answer). */
  findPeople(search: string): Promise<Person[]> {
    return this.db.user.findMany({
      where: { isActive: true, ...notDeleted, ...this.search(['displayName', 'email'], search) },
      orderBy: { displayName: 'asc' },
      take: 8,
      select: { id: true, displayName: true },
    });
  }

  /** Active systems with their roles, for a `systems` question (names only). */
  async systemChoices(): Promise<CatalogSystem[]> {
    const systems = await this.db.system.findMany({
      where: { status: 'ACTIVE', ...notDeleted },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        name: true,
        roles: { where: notDeleted, orderBy: { name: 'asc' }, select: { id: true, name: true } },
      },
    });
    return systems.filter((s) => s.roles.length > 0);
  }

  /** "System: Role" for live roles of active systems among `ids`. */
  async roleLabels(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.systemRole.findMany({
      where: { id: { in: [...ids] }, ...notDeleted, system: { status: 'ACTIVE', ...notDeleted } },
      select: { id: true, name: true, system: { select: { name: true } } },
    });
    return new Map(rows.map((r) => [r.id, `${r.system.name}: ${r.name}`]));
  }

  /** Display names of users on record (active or not) among `ids`. */
  async knownPeople(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] }, ...notDeleted },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }

  /** Display names of active users among `ids`. */
  async activePeople(ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.user.findMany({
      where: { id: { in: [...ids] }, isActive: true, ...notDeleted },
      select: { id: true, displayName: true },
    });
    return new Map(rows.map((r) => [r.id, r.displayName]));
  }
}

function itemColumns(data: ItemData) {
  const { form, ...rest } = data;
  return { ...rest, formSchema: toJsonText(form) };
}

function toItem(row: {
  id: string;
  serviceId: string | null;
  categoryId: string | null;
  name: string;
  description: string | null;
  icon: string | null;
  ticketType: string;
  formSchema: string | null;
  defaultTeamId: string | null;
  approvalChainId: string | null;
  costCategoryId: string | null;
  defaultEstimatedCost: { toFixed: (digits: number) => string } | null;
  budgetCheck: string;
  sortOrder: number;
  isActive: boolean;
}): CatalogItem {
  const { formSchema, ...rest } = row;
  const form: FormSchema = formSchema
    ? parseJsonText(formSchema, formSchemaSchema)
    : { fields: [] };
  // Written only through catalogItemInputSchema, so the type and mode are always valid ones.
  return {
    ...rest,
    ticketType: row.ticketType as V1TicketType,
    defaultEstimatedCost: row.defaultEstimatedCost?.toFixed(2) ?? null,
    budgetCheck: row.budgetCheck as CatalogItem['budgetCheck'],
    form,
  };
}

function labelsOf(text: string | null): FormLabels | null {
  return text ? parseJsonText(text, formLabelsSchema) : null;
}
