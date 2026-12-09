import type { TicketComment, commentCreateSchema } from '@itdesk/shared';
import type { z } from 'zod';
import type { EventBus } from '../../core/events/bus.ts';
import {
  ConflictError,
  ForbiddenError,
  UnknownReferenceError,
  ValidationError,
} from '../../core/errors.ts';
import { sanitizeRichText } from '../../core/html.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { FileService } from '../files/service.ts';
import type { AttachmentRow } from '../files/repo.ts';
import type { Principal } from '../rbac/principal.ts';
import './events.ts';
import { isFinal } from './lifecycle.ts';
import type { EventData, TicketChanges, TicketRepository, TicketRow } from './repo.ts';
import { ownership, type TicketService } from './service.ts';

/** Attachment entities owned by the tickets module (see `registerTicketFileAccess`). */
export const TICKET_FILES = 'Ticket';
export const COMMENT_FILES = 'TicketComment';

/** User ids from Tiptap mention nodes: `<span data-type="mention" data-id="…">`. */
export function mentionedIds(html: string): string[] {
  const ids = new Set<string>();
  for (const match of html.matchAll(/<span\b[^>]*\bdata-type="mention"[^>]*>/g)) {
    const id = /\bdata-id="([^"]{1,64})"/.exec(match[0])?.[1];
    if (id) ids.add(id);
  }
  return [...ids];
}

/** True when the sanitised HTML has no text and no image. */
export function isBlank(html: string): boolean {
  return !/<img\b/i.test(html) && html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '') === '';
}

/**
 * Conversation on a ticket (FR-TKT-4): public replies and internal notes, @mentions, attachments.
 *
 * - Public reply: the requester / "on behalf of" user, or anyone who may work the ticket.
 * - Internal note: `ticket.internal.write` plus work access; read with `ticket.internal.read`.
 * - First public reply from the desk sets `firstRespondedAt` and moves NEW → OPEN; a requester's
 *   reply moves PENDING → OPEN (setting `tickets.reopenOnRequesterReply`, docs/04-workflows.md §1).
 * - Closed/cancelled tickets take no replies (a mail reply opens a new ticket, M10).
 */
export class CommentService {
  private readonly repo: TicketRepository;
  private readonly tickets: TicketService;
  private readonly files: FileService;
  private readonly settings: SettingsService;
  private readonly bus: EventBus;
  private readonly now: () => Date;

  constructor(options: {
    repo: TicketRepository;
    tickets: TicketService;
    files: FileService;
    settings: SettingsService;
    bus: EventBus;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.tickets = options.tickets;
    this.files = options.files;
    this.settings = options.settings;
    this.bus = options.bus;
    this.now = options.now ?? (() => new Date());
  }

  async list(ticketId: string, principal: Principal): Promise<TicketComment[]> {
    const row = await this.tickets.requireReadable(ticketId, principal);
    const rows = await this.repo.comments(row.id, principal.has('ticket.internal.read'));
    const files = await this.files.viewsFor(
      COMMENT_FILES,
      rows.map((r) => r.id),
    );
    const requesters = new Set([row.requesterId, row.onBehalfOfId]);
    return rows.map((r) => ({
      ...r,
      fromRequester: r.author !== null && requesters.has(r.author.id),
      attachments: files.get(r.id) ?? [],
      createdAt: r.createdAt.toISOString(),
      editedAt: r.editedAt?.toISOString() ?? null,
    }));
  }

  async create(
    ticketId: string,
    input: z.infer<typeof commentCreateSchema>,
    principal: Principal,
    /** Set when the comment arrived by email: its Message-ID. */
    email?: { messageId: string },
  ): Promise<{ id: string }> {
    const me = principal.userId;
    const row = await this.tickets.requireReadable(ticketId, principal);
    const isRequester = me === row.requesterId || me === row.onBehalfOfId;
    const canWork = principal.canReach('ticket.update', ownership(row));
    if (input.visibility === 'INTERNAL') {
      if (!canWork || !principal.has('ticket.internal.write')) throw new ForbiddenError();
    } else if (!canWork && !isRequester) {
      throw new ForbiddenError();
    }
    if (row.mergedIntoId) {
      throw new ConflictError('ticket_merged', 'This ticket was merged into another ticket');
    }
    if (isFinal(row.statusCategory)) {
      throw new ConflictError('invalid_status_change', 'The ticket is closed');
    }

    const bodyHtml = sanitizeRichText(input.bodyHtml);
    if (isBlank(bodyHtml) && input.attachmentIds.length === 0) {
      throw new ValidationError([{ path: 'bodyHtml', message: 'Write a message or add a file' }]);
    }
    if (!(await this.files.ownsPending(input.attachmentIds, me))) {
      throw new UnknownReferenceError('attachmentIds');
    }
    // Requesters cannot pull people into the conversation; only the desk mentions.
    const mentions = canWork
      ? [...(await this.repo.activeUserIds(mentionedIds(bodyHtml)))].filter((u) => u !== me)
      : [];

    const { changes, events } = await this.sideEffects(
      row,
      input.visibility,
      isRequester && !canWork,
    );
    const id = await this.repo.createComment(
      row.id,
      {
        authorId: me,
        visibility: input.visibility,
        bodyHtml,
        channel: email ? 'EMAIL' : canWork && !isRequester ? 'AGENT' : 'PORTAL',
        externalId: email?.messageId ?? null,
      },
      changes,
      events,
      mentions,
    );
    await this.files.attachPending(input.attachmentIds, me, {
      entity: COMMENT_FILES,
      entityId: id,
    });
    await this.bus.emit('ticket.commented', {
      ticketId: row.id,
      commentId: id,
      authorId: me,
      visibility: input.visibility,
      fromRequester: isRequester && !canWork,
      mentionedUserIds: mentions,
    });
    if (events.length > 0) {
      await this.bus.emit('ticket.changed', {
        ticketId: row.id,
        actorId: me,
        kinds: events.map((e) => e.kind),
        ...(changes.statusCategory
          ? { statusCategory: { from: row.statusCategory, to: changes.statusCategory } }
          : {}),
      });
    }
    return { id };
  }

  /** Download check for ticket and comment files: see the ticket, and internal notes if internal. */
  async canDownload(principal: Principal, file: AttachmentRow): Promise<boolean> {
    let ticketId = file.entityId;
    if (file.entity === COMMENT_FILES) {
      const comment = await this.repo.findComment(file.entityId);
      if (!comment) return false;
      if (comment.visibility === 'INTERNAL' && !principal.has('ticket.internal.read')) return false;
      ticketId = comment.ticketId;
    }
    try {
      await this.tickets.requireReadable(ticketId, principal);
      return true;
    } catch {
      return false;
    }
  }

  private async sideEffects(
    row: TicketRow,
    visibility: 'PUBLIC' | 'INTERNAL',
    byRequester: boolean,
  ): Promise<{ changes: TicketChanges; events: EventData[] }> {
    const changes: TicketChanges = {};
    const events: EventData[] = [];
    if (visibility !== 'PUBLIC') return { changes, events };
    if (!byRequester) {
      if (!row.firstRespondedAt) changes.firstRespondedAt = this.now();
      if (row.statusCategory === 'NEW') await this.moveTo(row, 'OPEN', changes, events);
    } else if (
      row.statusCategory === 'PENDING' &&
      (await this.settings.get('tickets.reopenOnRequesterReply'))
    ) {
      await this.moveTo(row, 'OPEN', changes, events);
    }
    return { changes, events };
  }

  private async moveTo(
    row: TicketRow,
    category: 'OPEN',
    changes: TicketChanges,
    events: EventData[],
  ): Promise<void> {
    const status = await this.tickets.firstStatus(category);
    changes.statusId = status.id;
    changes.statusCategory = status.category;
    events.push(await this.tickets.statusEvent(row.statusId, status));
  }
}
