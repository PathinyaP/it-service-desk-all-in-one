import { BaseRepository, notDeleted, parseJsonText, toJsonText, type DbTx } from '@itdesk/db';
import {
  accessReviewScopeSchema,
  type AccessReviewDecision,
  type AccessReviewerRule,
  type AccessReviewScope,
  type AccessReviewStatus,
  type StatusCategory,
} from '@itdesk/shared';

export interface CampaignData {
  name: string;
  scope: AccessReviewScope;
  reviewerRule: AccessReviewerRule;
  reviewerId: string | null;
  dueAt: Date;
}

export interface CampaignRow extends CampaignData {
  id: string;
  status: AccessReviewStatus;
  startAt: Date;
  closedAt: Date | null;
  createdById: string | null;
  createdAt: Date;
}

export interface ItemRow {
  id: string;
  campaignId: string;
  grantId: string;
  userId: string | null;
  systemId: string;
  roleId: string;
  accountName: string;
  reviewerId: string;
  decision: AccessReviewDecision | null;
  comment: string | null;
  decidedAt: Date | null;
  followUpTicketId: string | null;
}

export interface NewItem {
  grantId: string;
  userId: string | null;
  systemId: string;
  roleId: string;
  accountName: string;
  reviewerId: string;
}

const campaignSelect = {
  id: true,
  name: true,
  scope: true,
  reviewerRule: true,
  reviewerId: true,
  startAt: true,
  dueAt: true,
  status: true,
  createdById: true,
  createdAt: true,
  closedAt: true,
} as const;

function toCampaign(row: {
  id: string;
  name: string;
  scope: string;
  reviewerRule: string;
  reviewerId: string | null;
  startAt: Date;
  dueAt: Date;
  status: string;
  createdById: string | null;
  createdAt: Date;
  closedAt: Date | null;
}): CampaignRow {
  return {
    ...row,
    scope: parseJsonText(row.scope, accessReviewScopeSchema),
    reviewerRule: row.reviewerRule as AccessReviewerRule,
    status: row.status as AccessReviewStatus,
  };
}

const itemSelect = {
  id: true,
  campaignId: true,
  grantId: true,
  userId: true,
  systemId: true,
  roleId: true,
  accountName: true,
  reviewerId: true,
  decision: true,
  comment: true,
  decidedAt: true,
  followUpTicketId: true,
} as const;

const toItem = (row: Omit<ItemRow, 'decision'> & { decision: string | null }): ItemRow => ({
  ...row,
  decision: row.decision as AccessReviewDecision | null,
});

/** Access review campaigns and their items (docs/11 §3.2). */
export class AccessReviewRepository extends BaseRepository {
  async list(limit = 200): Promise<CampaignRow[]> {
    const rows = await this.db.accessReviewCampaign.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: campaignSelect,
    });
    return rows.map(toCampaign);
  }

  async find(id: string): Promise<CampaignRow | null> {
    const row = await this.db.accessReviewCampaign.findFirst({
      where: { id },
      select: campaignSelect,
    });
    return row ? toCampaign(row) : null;
  }

  async create(data: CampaignData, createdById: string, at: Date): Promise<string> {
    const id = this.newId();
    await this.db.accessReviewCampaign.create({
      data: { id, ...data, scope: toJsonText(data.scope), startAt: at, createdById },
    });
    return id;
  }

  async update(id: string, data: CampaignData): Promise<void> {
    await this.db.accessReviewCampaign.update({
      where: { id },
      data: { ...data, scope: toJsonText(data.scope) },
    });
  }

  async setStatus(id: string, status: AccessReviewStatus, at: Date): Promise<void> {
    await this.db.accessReviewCampaign.update({
      where: { id },
      data: { status, ...(status === 'CLOSED' || status === 'CANCELLED' ? { closedAt: at } : {}) },
    });
  }

  /** Active grants in scope, with what the reviewer rules need. */
  async scopeGrants(scope: AccessReviewScope) {
    const rows = await this.db.accessGrant.findMany({
      where: {
        revokedAt: null,
        ...(scope.privilegedOnly ? { role: { isPrivileged: true } } : {}),
        account: {
          ...notDeleted,
          system: {
            ...notDeleted,
            status: 'ACTIVE',
            ...(scope.systemIds.length > 0 ? { id: { in: scope.systemIds } } : {}),
          },
        },
      },
      orderBy: [{ account: { system: { name: 'asc' } } }, { account: { accountName: 'asc' } }],
      select: {
        id: true,
        roleId: true,
        account: {
          select: {
            accountName: true,
            userId: true,
            ownerUserId: true,
            systemId: true,
            system: { select: { businessOwnerId: true } },
          },
        },
      },
    });
    return rows;
  }

  async people(ids: readonly (string | null)[]) {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map<string, Person>();
    const rows = await this.db.user.findMany({
      where: { id: { in: wanted }, ...notDeleted },
      select: { id: true, displayName: true, isActive: true, managerId: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  }

  /** Snapshot the items and open the campaign, in one transaction. */
  async start(id: string, items: readonly NewItem[], at: Date): Promise<void> {
    await this.transaction(async (tx: DbTx) => {
      for (let i = 0; i < items.length; i += 500) {
        await tx.accessReviewItem.createMany({
          data: items
            .slice(i, i + 500)
            .map((item) => ({ id: this.newId(), campaignId: id, ...item })),
        });
      }
      await tx.accessReviewCampaign.update({
        where: { id },
        data: { status: 'OPEN', startAt: at },
      });
    });
  }

  async items(
    where: { campaignIds: readonly string[] } | { reviewerId: string },
  ): Promise<ItemRow[]> {
    const rows = await this.db.accessReviewItem.findMany({
      where:
        'reviewerId' in where
          ? { reviewerId: where.reviewerId, campaign: { status: 'OPEN' } }
          : { campaignId: { in: [...where.campaignIds] } },
      orderBy: [{ campaignId: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: itemSelect,
    });
    return rows.map(toItem);
  }

  async itemsById(ids: readonly string[]): Promise<ItemRow[]> {
    const rows = await this.db.accessReviewItem.findMany({
      where: { id: { in: [...ids] } },
      select: itemSelect,
    });
    return rows.map(toItem);
  }

  async decide(
    id: string,
    data: {
      decision: AccessReviewDecision;
      comment: string | null;
      decidedAt: Date;
      followUpTicketId: string | null;
    },
  ): Promise<void> {
    await this.db.accessReviewItem.update({ where: { id }, data });
  }

  async systems(ids: readonly string[]) {
    const rows = await this.db.system.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true, technicalTeamId: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  }

  async roles(ids: readonly string[]) {
    const rows = await this.db.systemRole.findMany({
      where: { id: { in: [...new Set(ids)] } },
      select: { id: true, name: true, isPrivileged: true },
    });
    return new Map(rows.map((r) => [r.id, r]));
  }

  async tickets(ids: readonly (string | null)[]) {
    const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
    if (wanted.length === 0) return new Map<string, TicketState>();
    const rows = await this.db.ticket.findMany({
      where: { id: { in: wanted } },
      select: { id: true, number: true, statusCategory: true, resolvedAt: true },
    });
    return new Map(
      rows.map((r) => [r.id, { ...r, statusCategory: r.statusCategory as StatusCategory }]),
    );
  }
}

export interface Person {
  id: string;
  displayName: string;
  isActive: boolean;
  managerId: string | null;
}

export interface TicketState {
  id: string;
  number: string;
  statusCategory: StatusCategory;
  resolvedAt: Date | null;
}
