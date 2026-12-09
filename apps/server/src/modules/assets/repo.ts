import { BaseRepository, notDeleted, parseJsonText, toJsonText, type DbTx } from '@itdesk/db';
import {
  assetFieldDefSchema,
  type AssetEventKind,
  type AssetFieldDef,
  type AssetStatus,
} from '@itdesk/shared';
import { z } from 'zod';

/** What an asset stores (dates as `YYYY-MM-DD`, cost as exact text). */
export interface AssetData {
  assetTag: string;
  name: string;
  typeId: string;
  status: AssetStatus;
  manufacturer: string | null;
  model: string | null;
  serialNumber: string | null;
  assignedToId: string | null;
  locationId: string | null;
  purchaseDate: string | null;
  warrantyEnd: string | null;
  vendor: string | null;
  vendorId: string | null;
  cost: string | null;
  currency: string;
  notes: string | null;
  customFields: Record<string, string>;
}

export interface AssetRow extends AssetData {
  id: string;
  typeName: string;
  assignedToName: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TypeRow {
  id: string;
  key: string;
  name: string;
  fields: AssetFieldDef[];
  isActive: boolean;
  assetCount: number;
}

export interface TypeData {
  key: string;
  name: string;
  fields: AssetFieldDef[];
  isActive: boolean;
}

export interface EventData {
  kind: AssetEventKind;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  note: string | null;
}

export interface ListFilter {
  search?: string | undefined;
  typeId?: string | undefined;
  status?: AssetStatus | undefined;
  assignedToId?: string | undefined;
  locationId?: string | undefined;
  warrantyBefore?: string | undefined;
}

const fieldsSchema = z.array(assetFieldDefSchema);
const valuesSchema = z.record(z.string(), z.string());

const assetSelect = {
  id: true,
  assetTag: true,
  name: true,
  typeId: true,
  status: true,
  manufacturer: true,
  model: true,
  serialNumber: true,
  assignedToId: true,
  locationId: true,
  purchaseDate: true,
  warrantyEnd: true,
  vendor: true,
  vendorId: true,
  cost: true,
  currency: true,
  notes: true,
  customFields: true,
  createdAt: true,
  updatedAt: true,
  type: { select: { name: true } },
} as const;

const day = (value: string | null): Date | null =>
  value === null ? null : new Date(`${value}T00:00:00.000Z`);
const dayText = (value: Date | null): string | null => value?.toISOString().slice(0, 10) ?? null;

/** Assets: types, assets with their event history, and ticket links. */
export class AssetRepository extends BaseRepository {
  // --- types ---

  async listTypes(): Promise<TypeRow[]> {
    const rows = await this.db.assetType.findMany({
      where: notDeleted,
      orderBy: { name: 'asc' },
      select: {
        id: true,
        key: true,
        name: true,
        fieldSchema: true,
        isActive: true,
        _count: { select: { assets: { where: notDeleted } } },
      },
    });
    return rows.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      fields: r.fieldSchema ? parseJsonText(r.fieldSchema, fieldsSchema) : [],
      isActive: r.isActive,
      assetCount: r._count.assets,
    }));
  }

  async createType(data: TypeData): Promise<string> {
    const id = this.newId();
    await this.db.assetType.create({ data: { id, ...this.typeColumns(data) } });
    return id;
  }

  async updateType(id: string, data: TypeData): Promise<void> {
    await this.db.assetType.update({ where: { id }, data: this.typeColumns(data) });
  }

  /** Soft delete; the key gets a suffix so it can be used again. */
  async deleteType(id: string, key: string, at: Date): Promise<void> {
    await this.db.assetType.update({
      where: { id },
      data: { deletedAt: at, key: `${key}~deleted~${id}` },
    });
  }

  /** Key in use by a type, deleted ones excluded (their keys carry a suffix). */
  async typeKeyTaken(key: string, self?: string): Promise<boolean> {
    const found = await this.db.assetType.findFirst({ where: { key }, select: { id: true } });
    return found !== null && found.id !== self;
  }

  // --- assets ---

  async list(filter: ListFilter, limit = 500): Promise<AssetRow[]> {
    const rows = await this.db.asset.findMany({
      where: {
        ...notDeleted,
        ...(filter.typeId ? { typeId: filter.typeId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.assignedToId ? { assignedToId: filter.assignedToId } : {}),
        ...(filter.locationId ? { locationId: filter.locationId } : {}),
        ...(filter.warrantyBefore
          ? { warrantyEnd: { lte: new Date(`${filter.warrantyBefore}T00:00:00.000Z`) } }
          : {}),
        ...(filter.search
          ? this.search(['assetTag', 'name', 'serialNumber', 'model'], filter.search)
          : {}),
      },
      orderBy: filter.warrantyBefore ? [{ warrantyEnd: 'asc' }] : [{ assetTag: 'asc' }],
      take: limit,
      select: assetSelect,
    });
    return this.withNames(rows);
  }

  async find(id: string): Promise<AssetRow | null> {
    const row = await this.db.asset.findFirst({
      where: { id, ...notDeleted },
      select: assetSelect,
    });
    return row ? ((await this.withNames([row]))[0] ?? null) : null;
  }

  /** Live assets by tag (exact), for the import. */
  async byTags(tags: readonly string[]): Promise<AssetRow[]> {
    const rows = await this.db.asset.findMany({
      where: { assetTag: { in: [...tags] }, ...notDeleted },
      select: assetSelect,
    });
    return this.withNames(rows);
  }

  async tagTaken(tag: string, self?: string): Promise<boolean> {
    const found = await this.db.asset.findFirst({ where: { assetTag: tag }, select: { id: true } });
    return found !== null && found.id !== self;
  }

  async create(
    data: AssetData,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<string> {
    const id = this.newId();
    await this.transaction(async (tx) => {
      await this.createIn(tx, id, data, actorId, events);
    });
    return id;
  }

  async update(
    id: string,
    data: AssetData,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    await this.transaction(async (tx) => {
      await this.updateIn(tx, id, data, actorId, events);
    });
  }

  /** Import: every create and update in one transaction. */
  async applyAll(
    creates: readonly { data: AssetData; events: readonly EventData[] }[],
    updates: readonly { id: string; data: AssetData; events: readonly EventData[] }[],
    actorId: string | null,
  ): Promise<void> {
    await this.transaction(async (tx) => {
      for (const row of creates)
        await this.createIn(tx, this.newId(), row.data, actorId, row.events);
      for (const row of updates) await this.updateIn(tx, row.id, row.data, actorId, row.events);
    });
  }

  /** Soft delete; the tag gets a suffix so it can be used again (it is unique). */
  async softDelete(id: string, tag: string, at: Date): Promise<void> {
    await this.db.asset.update({
      where: { id },
      data: { deletedAt: at, assetTag: `${tag}~deleted~${id}` },
    });
  }

  async events(assetId: string): Promise<
    (EventData & {
      id: string;
      actorId: string | null;
      actorName: string | null;
      createdAt: Date;
    })[]
  > {
    const rows = await this.db.assetEvent.findMany({
      where: { assetId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    const names = await this.userNames(rows.map((r) => r.actorId));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as AssetEventKind,
      field: r.field,
      oldValue: r.oldValue,
      newValue: r.newValue,
      note: r.note,
      actorId: r.actorId,
      actorName: r.actorId ? (names.get(r.actorId) ?? null) : null,
      createdAt: r.createdAt,
    }));
  }

  // --- ticket links ---

  async ticketsOf(
    assetId: string,
  ): Promise<{ id: string; number: string; title: string; linkedAt: Date }[]> {
    const rows = await this.db.ticketAsset.findMany({
      where: { assetId, ticket: notDeleted },
      orderBy: { createdAt: 'desc' },
      take: 200,
      select: { createdAt: true, ticket: { select: { id: true, number: true, title: true } } },
    });
    return rows.map((r) => ({ ...r.ticket, linkedAt: r.createdAt }));
  }

  async assetsOfTicket(ticketId: string): Promise<AssetRow[]> {
    const links = await this.db.ticketAsset.findMany({
      where: { ticketId },
      select: { assetId: true },
    });
    const rows = await this.db.asset.findMany({
      where: { id: { in: links.map((l) => l.assetId) }, ...notDeleted },
      orderBy: { assetTag: 'asc' },
      select: assetSelect,
    });
    return this.withNames(rows);
  }

  async linkExists(ticketId: string, assetId: string): Promise<boolean> {
    return (await this.db.ticketAsset.count({ where: { ticketId, assetId } })) > 0;
  }

  async link(ticketId: string, assetId: string): Promise<void> {
    await this.db.ticketAsset.create({ data: { ticketId, assetId } });
  }

  async unlink(ticketId: string, assetId: string): Promise<void> {
    await this.db.ticketAsset.deleteMany({ where: { ticketId, assetId } });
  }

  // --- lookups for checks and the import ---

  async activeUserExists(id: string): Promise<boolean> {
    return (await this.db.user.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  async locationExists(id: string): Promise<boolean> {
    return (await this.db.location.count({ where: { id, ...notDeleted } })) > 0;
  }

  /** User ids by lower-case email (active users only). */
  async usersByEmails(emails: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({
      where: { emailNormalized: { in: [...emails] }, isActive: true, ...notDeleted },
      select: { id: true, emailNormalized: true },
    });
    return new Map(rows.map((r) => [r.emailNormalized, r.id]));
  }

  /** Emails by user id, for the export. */
  async emailsOf(ids: readonly string[]): Promise<Map<string, string>> {
    const rows = await this.db.user.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, email: true },
    });
    return new Map(rows.flatMap((r) => (r.email ? [[r.id, r.email] as const] : [])));
  }

  async vendorExists(id: string): Promise<boolean> {
    return (await this.db.vendor.count({ where: { id, ...notDeleted } })) > 0;
  }

  /** Budget vendors (module `budget`), for names in the history and import matching. */
  async vendors(): Promise<{ id: string; name: string; taxId: string | null }[]> {
    return this.db.vendor.findMany({
      where: notDeleted,
      select: { id: true, name: true, taxId: true },
    });
  }

  async locations(): Promise<{ id: string; name: string; code: string | null }[]> {
    return this.db.location.findMany({
      where: notDeleted,
      select: { id: true, name: true, code: true },
    });
  }

  // --- helpers ---

  private async createIn(
    tx: DbTx,
    id: string,
    data: AssetData,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    await tx.asset.create({ data: { id, ...this.columns(data) } });
    await this.addEvents(tx, id, actorId, events);
  }

  private async updateIn(
    tx: DbTx,
    id: string,
    data: AssetData,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    await tx.asset.update({ where: { id }, data: this.columns(data) });
    await this.addEvents(tx, id, actorId, events);
  }

  private async addEvents(
    tx: DbTx,
    assetId: string,
    actorId: string | null,
    events: readonly EventData[],
  ): Promise<void> {
    if (events.length === 0) return;
    await tx.assetEvent.createMany({
      data: events.map((e) => ({ id: this.newId(), assetId, actorId, ...e })),
    });
  }

  private columns(data: AssetData) {
    const { customFields, purchaseDate, warrantyEnd, ...rest } = data;
    return {
      ...rest,
      purchaseDate: day(purchaseDate),
      warrantyEnd: day(warrantyEnd),
      customFields: Object.keys(customFields).length > 0 ? toJsonText(customFields) : null,
    };
  }

  private typeColumns(data: TypeData) {
    const { fields, ...rest } = data;
    return { ...rest, fieldSchema: fields.length > 0 ? toJsonText(fields) : null };
  }

  /** Display names by user id. */
  async userNames(ids: readonly (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map();
    const users = await this.db.user.findMany({
      where: { id: { in: wanted } },
      select: { id: true, displayName: true },
    });
    return new Map(users.map((u) => [u.id, u.displayName]));
  }

  private async withNames(
    rows: readonly {
      id: string;
      assetTag: string;
      name: string;
      typeId: string;
      status: string;
      manufacturer: string | null;
      model: string | null;
      serialNumber: string | null;
      assignedToId: string | null;
      locationId: string | null;
      purchaseDate: Date | null;
      warrantyEnd: Date | null;
      vendor: string | null;
      vendorId: string | null;
      cost: { toFixed: (digits: number) => string } | null;
      currency: string | null;
      notes: string | null;
      customFields: string | null;
      createdAt: Date;
      updatedAt: Date;
      type: { name: string };
    }[],
  ): Promise<AssetRow[]> {
    const names = await this.userNames(rows.map((r) => r.assignedToId));
    return rows.map(({ type, cost, purchaseDate, warrantyEnd, customFields, ...r }) => ({
      ...r,
      status: r.status as AssetStatus,
      typeName: type.name,
      assignedToName: r.assignedToId ? (names.get(r.assignedToId) ?? null) : null,
      purchaseDate: dayText(purchaseDate),
      warrantyEnd: dayText(warrantyEnd),
      cost: cost?.toFixed(2) ?? null,
      currency: r.currency ?? 'THB',
      customFields: customFields ? parseJsonText(customFields, valuesSchema) : {},
    }));
  }
}
