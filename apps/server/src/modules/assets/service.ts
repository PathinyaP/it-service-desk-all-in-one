import {
  ASSET_CUSTOM_COLUMN_PREFIX,
  ASSET_IMPORT_COLUMNS,
  ASSET_IMPORT_MAX_ROWS,
  CsvError,
  parseCsvRecords,
  type AssetDetail,
  type assetInputSchema,
  type assetListQuerySchema,
  type AssetImportResult,
  type AssetSummary,
  type AssetType,
  type assetTypeInputSchema,
  type TicketDetail,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { Principal } from '../rbac/principal.ts';
import { defaultMapping, isImportColumn, planImport, type ImportContext } from './import.ts';
import type { AssetData, AssetRepository, AssetRow, TypeRow } from './repo.ts';
import { assetEvents, checkCustomFields } from './rules.ts';

type AssetInput = z.infer<typeof assetInputSchema>;
type TypeInput = z.infer<typeof assetTypeInputSchema>;
type ListQuery = z.infer<typeof assetListQuerySchema>;

/** The part of the ticket service ticket links need (row scope included). */
export interface TicketReader {
  get(id: string, principal: Principal): Promise<TicketDetail>;
}

const EXPORT_MAX_ROWS = 50_000;

/**
 * Assets (FR-AST-1..5). Readers with `asset.read.own` see only assets assigned to them; with
 * `asset.read.all` every asset and its ticket history. `asset.write` creates, changes, assigns,
 * links to tickets, imports and manages types. Every change of an asset adds history events.
 */
export class AssetService {
  private readonly repo: AssetRepository;
  private readonly audit: AuditService;
  private readonly tickets: TicketReader;
  private readonly now: () => Date;

  constructor(options: {
    repo: AssetRepository;
    audit: AuditService;
    tickets: TicketReader;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.tickets = options.tickets;
    this.now = options.now ?? (() => new Date());
  }

  // --- types ---

  async listTypes(): Promise<AssetType[]> {
    return this.repo.listTypes();
  }

  async createType(input: TypeInput, actor: AuditActor): Promise<{ id: string }> {
    if (await this.repo.typeKeyTaken(input.key))
      throw new ConflictError('name_taken', 'Key in use');
    const id = await this.repo.createType(input);
    await this.record(actor, 'asset.type.created', 'AssetType', id, { ...input });
    return { id };
  }

  async updateType(id: string, input: TypeInput, actor: AuditActor): Promise<void> {
    await this.type(id);
    if (await this.repo.typeKeyTaken(input.key, id)) {
      throw new ConflictError('name_taken', 'Key in use');
    }
    // Stored values of removed fields stay on the assets; they show again if the field returns.
    await this.repo.updateType(id, input);
    await this.record(actor, 'asset.type.updated', 'AssetType', id, { ...input });
  }

  async deleteType(id: string, actor: AuditActor): Promise<void> {
    const type = await this.type(id);
    if (type.assetCount > 0) throw new ConflictError('in_use', 'Assets use this type');
    await this.repo.deleteType(id, type.key, this.now());
    await this.record(actor, 'asset.type.deleted', 'AssetType', id, { key: type.key });
  }

  // --- assets ---

  async list(query: ListQuery, principal: Principal): Promise<AssetSummary[]> {
    const own = principal.scope('asset.read') !== 'all';
    const rows = await this.repo.list(own ? { ...query, assignedToId: principal.userId } : query);
    return rows.map(summary);
  }

  async get(id: string, principal: Principal): Promise<AssetDetail> {
    const row = await this.reachable(id, principal);
    const all = principal.scope('asset.read') === 'all';
    const [events, tickets] = await Promise.all([
      this.repo.events(id),
      all ? this.repo.ticketsOf(id) : Promise.resolve([]),
    ]);
    return {
      ...summary(row),
      purchaseDate: row.purchaseDate,
      vendor: row.vendor,
      vendorId: row.vendorId,
      cost: row.cost,
      currency: row.currency,
      notes: row.notes,
      customFields: row.customFields,
      createdAt: row.createdAt.toISOString(),
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        actor: e.actorId ? { id: e.actorId, displayName: e.actorName ?? '' } : null,
        field: e.field,
        oldValue: e.oldValue,
        newValue: e.newValue,
        note: e.note,
        createdAt: e.createdAt.toISOString(),
      })),
      tickets: tickets.map((t) => ({ ...t, linkedAt: t.linkedAt.toISOString() })),
    };
  }

  async create(input: AssetInput, principal: Principal): Promise<{ id: string }> {
    const data = await this.checked(input, null);
    if (await this.repo.tagTaken(data.assetTag)) {
      throw new ConflictError('asset_tag_taken', 'Asset tag in use');
    }
    const id = await this.repo.create(
      data,
      principal.userId,
      assetEvents(null, data, await this.names([data])),
    );
    return { id };
  }

  async update(id: string, input: AssetInput, principal: Principal): Promise<void> {
    const before = await this.asset(id);
    const data = await this.checked(input, before);
    if (await this.repo.tagTaken(data.assetTag, id)) {
      throw new ConflictError('asset_tag_taken', 'Asset tag in use');
    }
    const events = assetEvents(before, data, await this.names([before, data]));
    if (events.length > 0) await this.repo.update(id, data, principal.userId, events);
  }

  async delete(id: string, actor: AuditActor): Promise<void> {
    const before = await this.asset(id);
    await this.repo.softDelete(id, before.assetTag, this.now());
    await this.record(actor, 'asset.deleted', 'Asset', id, {
      assetTag: before.assetTag,
      name: before.name,
    });
  }

  // --- ticket links (FR-AST-3) ---

  async assetsOfTicket(ticketId: string, principal: Principal): Promise<AssetSummary[]> {
    await this.tickets.get(ticketId, principal);
    return (await this.repo.assetsOfTicket(ticketId)).map(summary);
  }

  async link(ticketId: string, assetId: string, principal: Principal): Promise<void> {
    await this.tickets.get(ticketId, principal);
    await this.asset(assetId);
    if (await this.repo.linkExists(ticketId, assetId)) {
      throw new ConflictError('link_exists', 'The asset is already linked');
    }
    await this.repo.link(ticketId, assetId);
  }

  async unlink(ticketId: string, assetId: string, principal: Principal): Promise<void> {
    await this.tickets.get(ticketId, principal);
    if (!(await this.repo.linkExists(ticketId, assetId))) throw new NotFoundError();
    await this.repo.unlink(ticketId, assetId);
  }

  // --- CSV (FR-AST-4) ---

  async importCsv(
    csv: string,
    mapping: Record<string, string> | undefined,
    dryRun: boolean,
    principal: Principal,
    actor: AuditActor,
  ): Promise<AssetImportResult> {
    let parsed: ReturnType<typeof parseCsvRecords>;
    try {
      parsed = parseCsvRecords(csv);
    } catch (error) {
      if (error instanceof CsvError) {
        throw new AppError(400, 'csv_invalid', error.message, { line: error.line });
      }
      throw error;
    }
    const used = mapping ?? defaultMapping(parsed.header);
    const badColumns = Object.keys(used).filter((c) => !isImportColumn(c));
    const missingHeaders = Object.values(used).filter((h) => !parsed.header.includes(h));
    if (used.assetTag === undefined || badColumns.length > 0 || missingHeaders.length > 0) {
      throw new AppError(400, 'csv_invalid', 'The column mapping is not valid', {
        unknownColumns: badColumns,
        missingHeaders,
        required: ['assetTag'],
      });
    }
    if (parsed.records.length > ASSET_IMPORT_MAX_ROWS) {
      throw new AppError(400, 'csv_invalid', `At most ${String(ASSET_IMPORT_MAX_ROWS)} rows`, {
        maxRows: ASSET_IMPORT_MAX_ROWS,
      });
    }

    const rows = planImport(used, parsed.records, await this.importContext(used, parsed.records));
    const totals = { create: 0, update: 0, unchanged: 0, error: 0 };
    for (const row of rows) totals[row.action] += 1;
    const applied = !dryRun && totals.error === 0 && totals.create + totals.update > 0;
    if (applied) {
      const names = await this.names(
        rows.flatMap((r) => (r.existing ? [r.existing, r.data] : [r.data])),
      );
      await this.repo.applyAll(
        rows
          .filter((r) => r.action === 'create')
          .map((r) => ({ data: r.data, events: assetEvents(null, r.data, names) })),
        rows.flatMap((r) =>
          r.action === 'update' && r.existing
            ? [{ id: r.existing.id, data: r.data, events: assetEvents(r.existing, r.data, names) }]
            : [],
        ),
        principal.userId,
      );
    }
    if (!dryRun) await this.record(actor, 'asset.import', 'Asset', null, { applied, ...totals });
    return {
      dryRun,
      applied,
      totals,
      rows: rows.map(({ line, assetTag, action, issues }) => ({ line, assetTag, action, issues })),
    };
  }

  /** CSV with the import column names, so the file imports back unchanged. */
  /** Assets as header + rows in the import's columns (CSV/XLSX export). */
  async exportRows(query: ListQuery): Promise<string[][]> {
    const [rows, types, locations] = await Promise.all([
      this.repo.list(query, EXPORT_MAX_ROWS),
      this.repo.listTypes(),
      this.repo.locations(),
    ]);
    const emails = await this.repo.emailsOf(
      rows.flatMap((r) => (r.assignedToId ? [r.assignedToId] : [])),
    );
    const typeKey = new Map(types.map((t) => [t.id, t.key]));
    const place = new Map(locations.map((l) => [l.id, l.code ?? l.name]));
    const customKeys = [...new Set(types.flatMap((t) => t.fields.map((f) => f.key)))].sort();
    const header = [
      ...ASSET_IMPORT_COLUMNS,
      ...customKeys.map((k) => `${ASSET_CUSTOM_COLUMN_PREFIX}${k}`),
    ];
    const body = rows.map((r) => [
      r.assetTag,
      r.name,
      typeKey.get(r.typeId) ?? '',
      r.status,
      r.manufacturer ?? '',
      r.model ?? '',
      r.serialNumber ?? '',
      r.assignedToId ? (emails.get(r.assignedToId) ?? '') : '',
      r.locationId ? (place.get(r.locationId) ?? '') : '',
      r.purchaseDate ?? '',
      r.warrantyEnd ?? '',
      r.vendor ?? '',
      r.cost ?? '',
      r.currency,
      r.notes ?? '',
      ...customKeys.map((k) => r.customFields[k] ?? ''),
    ]);
    return [header, ...body];
  }

  // --- helpers ---

  /** Input → stored data, with references and custom fields checked. */
  private async checked(input: AssetInput, before: AssetRow | null): Promise<AssetData> {
    const type = (await this.repo.listTypes()).find((t) => t.id === input.typeId);
    // An inactive type is not offered for new assets; existing ones keep theirs.
    if (!type || (!type.isActive && before?.typeId !== type.id)) {
      throw new UnknownReferenceError('typeId');
    }
    if (
      input.assignedToId &&
      input.assignedToId !== before?.assignedToId &&
      !(await this.repo.activeUserExists(input.assignedToId))
    ) {
      throw new UnknownReferenceError('assignedToId');
    }
    if (input.locationId && !(await this.repo.locationExists(input.locationId))) {
      throw new UnknownReferenceError('locationId');
    }
    if (input.vendorId && !(await this.repo.vendorExists(input.vendorId))) {
      throw new UnknownReferenceError('vendorId');
    }
    const custom = checkCustomFields(type.fields, input.customFields);
    const first = custom.issues[0];
    if (first) {
      throw new AppError(400, 'invalid_custom_field', `Custom field ${first.key}: ${first.code}`, {
        field: first.key,
        reason: first.code,
      });
    }
    return {
      assetTag: input.assetTag,
      name: input.name,
      typeId: input.typeId,
      status: input.status,
      manufacturer: input.manufacturer,
      model: input.model,
      serialNumber: input.serialNumber,
      assignedToId: input.assignedToId,
      locationId: input.locationId,
      purchaseDate: input.purchaseDate,
      warrantyEnd: input.warrantyEnd,
      vendor: input.vendor,
      vendorId: input.vendorId,
      cost: input.cost === null ? null : Number(input.cost).toFixed(2),
      currency: input.currency,
      notes: input.notes,
      customFields: custom.values,
    };
  }

  /** Display names of the users, types and locations the rows point at (for history events). */
  private async names(rows: readonly AssetData[]): Promise<Map<string, string>> {
    const [users, types, locations, vendors] = await Promise.all([
      this.repo.userNames(rows.map((r) => r.assignedToId)),
      this.repo.listTypes(),
      this.repo.locations(),
      this.repo.vendors(),
    ]);
    return new Map([
      ...users,
      ...types.map((t) => [t.id, t.name] as const),
      ...locations.map((l) => [l.id, l.name] as const),
      ...vendors.map((v) => [v.id, v.name] as const),
    ]);
  }

  private async importContext(
    mapping: Readonly<Record<string, string>>,
    records: readonly { values: Record<string, string> }[],
  ): Promise<ImportContext> {
    const cells = (column: string) => {
      const header = mapping[column];
      return header === undefined
        ? []
        : records.map((r) => (r.values[header] ?? '').trim()).filter((v) => v !== '');
    };
    const [assets, types, users, locations, vendors] = await Promise.all([
      this.repo.byTags(cells('assetTag')),
      this.repo.listTypes(),
      this.repo.usersByEmails(cells('assignedTo').map((e) => e.toLowerCase())),
      this.repo.locations(),
      this.repo.vendors(),
    ]);
    const vendorMap = new Map<string, string>();
    for (const v of vendors) vendorMap.set(v.name.toLowerCase(), v.id);
    for (const v of vendors) if (v.taxId) vendorMap.set(v.taxId.toLowerCase(), v.id);
    const typeMap = new Map<string, TypeRow>();
    const locationMap = new Map<string, string>();
    // Names first, so a key or code that equals another row's name wins.
    for (const t of types) typeMap.set(t.name.toLowerCase(), t);
    for (const t of types) typeMap.set(t.key.toLowerCase(), t);
    for (const l of locations) locationMap.set(l.name.toLowerCase(), l.id);
    for (const l of locations) if (l.code) locationMap.set(l.code.toLowerCase(), l.id);
    return {
      assets: new Map(assets.map((a) => [a.assetTag, a])),
      types: typeMap,
      users,
      locations: locationMap,
      vendors: vendorMap,
    };
  }

  private async reachable(id: string, principal: Principal): Promise<AssetRow> {
    const row = await this.asset(id);
    principal.assertCanReach('asset.read', { userIds: [row.assignedToId], teamIds: [] });
    return row;
  }

  private async asset(id: string): Promise<AssetRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  private async type(id: string): Promise<TypeRow> {
    const found = (await this.repo.listTypes()).find((t) => t.id === id);
    if (!found) throw new NotFoundError();
    return found;
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string | null,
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

function summary(row: AssetRow): AssetSummary {
  return {
    id: row.id,
    assetTag: row.assetTag,
    name: row.name,
    typeId: row.typeId,
    typeName: row.typeName,
    status: row.status,
    manufacturer: row.manufacturer,
    model: row.model,
    serialNumber: row.serialNumber,
    assignedTo: row.assignedToId
      ? { id: row.assignedToId, displayName: row.assignedToName ?? '' }
      : null,
    locationId: row.locationId,
    warrantyEnd: row.warrantyEnd,
    updatedAt: row.updatedAt.toISOString(),
  };
}
