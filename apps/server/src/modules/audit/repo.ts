import { BaseRepository } from '@itdesk/db';

export interface AuditRow {
  id: string;
  at: Date;
  actorId: string | null;
  actorIp: string | null;
  action: string;
  entity: string | null;
  entityId: string | null;
  details: string | null;
}

export interface AuditFilter {
  from?: Date;
  to?: Date;
  actorId?: string;
  action?: string;
  entity?: string;
  entityId?: string;
  /** Return rows with an id below this one (UUIDv7 ids sort by time). */
  before?: string;
  limit: number;
}

/** Append-only: there is deliberately no update or delete here (retention job comes in M12). */
export class AuditRepository extends BaseRepository {
  async append(row: Omit<AuditRow, 'id' | 'at'>): Promise<void> {
    await this.db.auditLog.create({ data: { id: this.newId(), ...row } });
  }

  list(filter: AuditFilter): Promise<AuditRow[]> {
    const action = filter.action;
    return this.db.auditLog.findMany({
      where: {
        ...(filter.from || filter.to
          ? {
              at: {
                ...(filter.from ? { gte: filter.from } : {}),
                ...(filter.to ? { lt: filter.to } : {}),
              },
            }
          : {}),
        ...(filter.actorId ? { actorId: filter.actorId } : {}),
        ...(action ? (action.endsWith('.') ? { action: { startsWith: action } } : { action }) : {}),
        ...(filter.entity ? { entity: filter.entity } : {}),
        ...(filter.entityId ? { entityId: filter.entityId } : {}),
        ...(filter.before ? { id: { lt: filter.before } } : {}),
      },
      orderBy: { id: 'desc' },
      take: filter.limit,
    });
  }
}
