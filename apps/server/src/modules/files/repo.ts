import { BaseRepository, notDeleted } from '@itdesk/db';

export interface AttachmentRow {
  id: string;
  entity: string;
  entityId: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  storageKey: string;
  sha256: string;
  isInline: boolean;
  uploadedById: string | null;
  createdAt: Date;
}

/** `Attachment` metadata; bytes live in the storage provider. */
export class AttachmentRepository extends BaseRepository {
  async create(row: Omit<AttachmentRow, 'id' | 'createdAt'>): Promise<AttachmentRow> {
    return this.db.attachment.create({ data: { id: this.newId(), ...row } });
  }

  findById(id: string): Promise<AttachmentRow | null> {
    return this.db.attachment.findFirst({ where: { id, ...notDeleted } });
  }

  /** Re-point a pending upload to the record it belongs to (used by tickets, KB …). */
  async attach(
    id: string,
    from: { entity: string; entityId: string },
    to: { entity: string; entityId: string },
  ) {
    const updated = await this.db.attachment.updateMany({
      where: { id, entity: from.entity, entityId: from.entityId, ...notDeleted },
      data: { entity: to.entity, entityId: to.entityId },
    });
    return updated.count === 1;
  }

  /** Rows of these ids that are pending uploads of `uploaderId`. */
  pendingOf(ids: readonly string[], pending: { entity: string; entityId: string }) {
    if (ids.length === 0) return Promise.resolve([]);
    return this.db.attachment.findMany({
      where: { id: { in: [...ids] }, ...pending, ...notDeleted },
      select: { id: true },
    });
  }

  async attachMany(
    ids: readonly string[],
    from: { entity: string; entityId: string },
    to: { entity: string; entityId: string },
  ): Promise<number> {
    if (ids.length === 0) return 0;
    const updated = await this.db.attachment.updateMany({
      where: { id: { in: [...ids] }, ...from, ...notDeleted },
      data: to,
    });
    return updated.count;
  }

  listFor(entity: string, entityIds: readonly string[]): Promise<AttachmentRow[]> {
    if (entityIds.length === 0) return Promise.resolve([]);
    return this.db.attachment.findMany({
      where: { entity, entityId: { in: [...entityIds] }, ...notDeleted },
      orderBy: { createdAt: 'asc' },
    });
  }

  findOrphans(entity: string, before: Date): Promise<AttachmentRow[]> {
    return this.db.attachment.findMany({
      where: { entity, createdAt: { lt: before } },
      take: 500,
    });
  }

  async deleteById(id: string): Promise<void> {
    await this.db.attachment.deleteMany({ where: { id } });
  }
}
