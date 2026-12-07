import { BaseRepository, notDeleted } from '@itdesk/db';
import type { CannedResponse, cannedInputSchema } from '@itdesk/shared';
import type { z } from 'zod';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { ForbiddenError, NotFoundError, UnknownReferenceError } from '../../core/errors.ts';
import { sanitizeRichText } from '../../core/html.ts';
import type { Principal } from '../rbac/principal.ts';
import type { TicketService } from './service.ts';

interface CannedRow {
  id: string;
  title: string;
  bodyHtml: string;
  ownerId: string | null;
  teamId: string | null;
  isShared: boolean;
  updatedAt: Date;
}

/** Canned responses plus the few names the placeholders need. */
export class CannedRepository extends BaseRepository {
  /** Own personal ones, and shared ones for everyone or for one of `teamIds`. */
  async visible(
    userId: string,
    teamIds: readonly string[],
    search: string | undefined,
  ): Promise<(CannedRow & { teamName: string | null })[]> {
    const rows = await this.db.cannedResponse.findMany({
      where: {
        AND: [
          notDeleted,
          {
            OR: [
              { ownerId: userId, isShared: false },
              { isShared: true, teamId: null },
              ...(teamIds.length > 0 ? [{ isShared: true, teamId: { in: [...teamIds] } }] : []),
            ],
          },
          ...(search ? [this.search(['title'], search)] : []),
        ],
      },
      orderBy: [{ title: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    const teamIdsUsed = [...new Set(rows.flatMap((r) => (r.teamId ? [r.teamId] : [])))];
    const teams = await this.db.team.findMany({
      where: { id: { in: teamIdsUsed } },
      select: { id: true, name: true },
    });
    const names = new Map(teams.map((t) => [t.id, t.name]));
    return rows.map((r) => ({ ...r, teamName: r.teamId ? (names.get(r.teamId) ?? null) : null }));
  }

  find(id: string): Promise<CannedRow | null> {
    return this.db.cannedResponse.findFirst({ where: { id, ...notDeleted } });
  }

  async create(data: Omit<CannedRow, 'id' | 'updatedAt'>): Promise<string> {
    const id = this.newId();
    await this.db.cannedResponse.create({ data: { id, ...data } });
    return id;
  }

  async update(id: string, data: Omit<CannedRow, 'id' | 'updatedAt' | 'ownerId'>): Promise<void> {
    await this.db.cannedResponse.update({ where: { id }, data });
  }

  async softDelete(id: string, at: Date): Promise<void> {
    await this.db.cannedResponse.update({ where: { id }, data: { deletedAt: at } });
  }

  async activeTeamExists(id: string): Promise<boolean> {
    return (await this.db.team.count({ where: { id, isActive: true, ...notDeleted } })) > 0;
  }

  findUser(id: string): Promise<{ displayName: string; firstName: string | null } | null> {
    return this.db.user.findFirst({
      where: { id },
      select: { displayName: true, firstName: true },
    });
  }
}

/** `{{ name }}` → escaped value; unknown placeholders stay as typed so mistakes are visible. */
export function fillPlaceholders(html: string, values: Readonly<Record<string, string>>): string {
  return html.replace(/\{\{\s*([a-zA-Z.]+)\s*\}\}/g, (whole, name: string) => {
    const value = values[name];
    return value === undefined ? whole : escapeHtml(value);
  });
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * FR-TKT-8. Anyone who works tickets keeps personal responses; shared ones (for everyone or one
 * team) need `canned.manage`. Bodies are sanitised on save; placeholders are filled per ticket.
 */
export class CannedService {
  private readonly repo: CannedRepository;
  private readonly tickets: TicketService;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: {
    repo: CannedRepository;
    tickets: TicketService;
    audit: AuditService;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.tickets = options.tickets;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  async list(principal: Principal, search?: string): Promise<CannedResponse[]> {
    const rows = await this.repo.visible(principal.userId, principal.teamIds, search);
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      bodyHtml: r.bodyHtml,
      isShared: r.isShared,
      teamId: r.teamId,
      teamName: r.teamName,
      canEdit: this.canEdit(principal, r),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async create(
    input: z.infer<typeof cannedInputSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    const data = await this.prepare(input, principal);
    const id = await this.repo.create({ ...data, ownerId: principal.userId });
    if (data.isShared) await this.record(actor, 'canned.created', id, data.title);
    return { id };
  }

  async update(
    id: string,
    input: z.infer<typeof cannedInputSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<void> {
    const row = await this.editable(id, principal);
    const data = await this.prepare(input, principal);
    await this.repo.update(id, data);
    if (row.isShared || data.isShared) await this.record(actor, 'canned.updated', id, data.title);
  }

  async delete(id: string, principal: Principal, actor: AuditActor): Promise<void> {
    const row = await this.editable(id, principal);
    await this.repo.softDelete(id, this.now());
    if (row.isShared) await this.record(actor, 'canned.deleted', id, row.title);
  }

  /** The body with placeholders filled for a ticket the caller can read. */
  async render(id: string, ticketId: string, principal: Principal): Promise<{ html: string }> {
    const canned = (await this.list(principal)).find((c) => c.id === id);
    if (!canned) throw new NotFoundError();
    const ticket = await this.tickets.get(ticketId, principal);
    const [requester, agent] = await Promise.all([
      this.repo.findUser(ticket.requester.id),
      this.repo.findUser(principal.userId),
    ]);
    const name = requester?.displayName ?? ticket.requester.displayName;
    return {
      html: fillPlaceholders(canned.bodyHtml, {
        'requester.firstName': requester?.firstName ?? name.split(/\s+/)[0] ?? name,
        'requester.name': name,
        'ticket.number': ticket.number,
        'ticket.title': ticket.title,
        'agent.name': agent?.displayName ?? '',
      }),
    };
  }

  private canEdit(principal: Principal, row: CannedRow): boolean {
    return row.isShared ? principal.has('canned.manage') : row.ownerId === principal.userId;
  }

  /** Visible (else 404) and the caller's to change (else 403). */
  private async editable(id: string, principal: Principal): Promise<CannedRow> {
    const row = await this.repo.find(id);
    const visible =
      row &&
      (row.isShared
        ? row.teamId === null || principal.teamIds.includes(row.teamId)
        : row.ownerId === principal.userId);
    if (!row || !visible) throw new NotFoundError();
    if (!this.canEdit(principal, row)) throw new ForbiddenError();
    return row;
  }

  private async prepare(
    input: z.infer<typeof cannedInputSchema>,
    principal: Principal,
  ): Promise<Omit<CannedRow, 'id' | 'updatedAt' | 'ownerId'>> {
    if (input.isShared && !principal.has('canned.manage')) throw new ForbiddenError();
    const teamId = input.isShared ? input.teamId : null;
    if (teamId && !(await this.repo.activeTeamExists(teamId))) {
      throw new UnknownReferenceError('teamId');
    }
    return {
      title: input.title,
      bodyHtml: sanitizeRichText(input.bodyHtml),
      isShared: input.isShared,
      teamId,
    };
  }

  private async record(actor: AuditActor, action: string, id: string, title: string) {
    await this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'CannedResponse',
      entityId: id,
      details: { title },
    });
  }
}
