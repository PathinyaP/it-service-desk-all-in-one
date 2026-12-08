import type {
  KbArticleDetail,
  kbArticleInputSchema,
  KbArticleSummary,
  KbAudience,
  KbCategory,
  kbCategoryInputSchema,
  kbListQuerySchema,
  KbReadArticle,
  kbReadQuerySchema,
  KbReadSummary,
  KbStatus,
  kbTranslationInputSchema,
  KbVersion,
  TicketDetail,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import { sanitizeRichText } from '../../core/html.ts';
import { escapeHtml } from '../../core/i18n/email.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { Principal } from '../rbac/principal.ts';
import type { ArticleRow, KbRepository, VersionData } from './repo.ts';

type ArticleInput = z.infer<typeof kbArticleInputSchema>;
type TranslationInput = z.infer<typeof kbTranslationInputSchema>;

/** The part of the ticket service "create KB from ticket" needs (row scope included). */
export interface TicketReader {
  get(id: string, principal: Principal): Promise<TicketDetail>;
}

/** Status changes a writer may make; publishers (`kb.publish`) may make any. */
const WRITER_STATUSES: readonly KbStatus[] = ['DRAFT', 'REVIEW'];

export function canChangeStatus(from: KbStatus, to: KbStatus, canPublish: boolean): boolean {
  return canPublish || (WRITER_STATUSES.includes(from) && WRITER_STATUSES.includes(to));
}

/** Plain-text start of an HTML body for result lists. */
export function excerptOf(html: string, length = 200): string {
  const text = html
    .replace(/<[^>]*>/g, ' ')
    .replaceAll('&nbsp;', ' ')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
}

/**
 * Knowledge base (FR-KB-1..4). Writers (`kb.write`) draft and send for review; publishers
 * (`kb.publish`) publish, archive, delete and are the only ones who change published text.
 * Every change of a title or body keeps a version. Readers see published articles of their
 * audience in their language, falling back to the base language.
 */
export class KbService {
  private readonly repo: KbRepository;
  private readonly audit: AuditService;
  private readonly tickets: TicketReader;
  private readonly locales: () => readonly string[];
  private readonly defaultLocale: () => Promise<string>;
  private readonly now: () => Date;

  constructor(options: {
    repo: KbRepository;
    audit: AuditService;
    tickets: TicketReader;
    locales: () => readonly string[];
    defaultLocale: () => Promise<string>;
    now?: () => Date;
  }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.tickets = options.tickets;
    this.locales = options.locales;
    this.defaultLocale = options.defaultLocale;
    this.now = options.now ?? (() => new Date());
  }

  // --- categories ---

  listCategories(): Promise<KbCategory[]> {
    return this.repo.listCategories();
  }

  async createCategory(
    input: z.infer<typeof kbCategoryInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    await this.checkCategoryName(input.name);
    const id = await this.repo.createCategory(input);
    await this.record(actor, 'kb.category.created', 'KbCategory', id, { ...input });
    return { id };
  }

  async updateCategory(
    id: string,
    input: z.infer<typeof kbCategoryInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    await this.category(id);
    await this.checkCategoryName(input.name, id);
    await this.repo.updateCategory(id, input);
    await this.record(actor, 'kb.category.updated', 'KbCategory', id, { ...input });
  }

  async deleteCategory(id: string, actor: AuditActor): Promise<void> {
    const before = await this.category(id);
    if (await this.repo.categoryInUse(id)) {
      throw new ConflictError('in_use', 'Articles use this category');
    }
    await this.repo.deleteCategory(id, this.now());
    await this.record(actor, 'kb.category.deleted', 'KbCategory', id, { name: before.name });
  }

  // --- articles ---

  async list(filter: z.infer<typeof kbListQuerySchema>): Promise<KbArticleSummary[]> {
    return (await this.repo.list(filter)).map(summary);
  }

  async get(id: string): Promise<KbArticleDetail> {
    const row = await this.article(id);
    const translations = await this.repo.translations(id);
    return {
      ...summary(row),
      bodyHtml: row.bodyHtml,
      sourceTicketId: row.sourceTicketId,
      publishedAt: row.publishedAt?.toISOString() ?? null,
      translations: translations.map((t) => ({ ...t, updatedAt: t.updatedAt.toISOString() })),
    };
  }

  async create(input: ArticleInput, principal: Principal): Promise<{ id: string }> {
    const locale = input.locale ?? (await this.defaultLocale());
    this.checkLocale(locale);
    await this.checkCategory(input.categoryId);
    const id = await this.repo.create(
      { ...this.data(input), locale, authorId: principal.userId, sourceTicketId: null },
      input.changeNote ?? null,
    );
    return { id };
  }

  /** Published and archived text belongs to publishers; writers change drafts only. */
  async update(id: string, input: ArticleInput, principal: Principal): Promise<void> {
    const row = await this.article(id);
    if (!WRITER_STATUSES.includes(row.status) && !principal.has('kb.publish')) {
      throw new ForbiddenError();
    }
    await this.checkCategory(input.categoryId);
    const data = this.data(input);
    const changed = data.title !== row.title || data.bodyHtml !== row.bodyHtml;
    await this.repo.update(
      id,
      data,
      changed ? this.version(row.locale, row.version + 1, data, input, principal) : null,
    );
  }

  async setStatus(
    id: string,
    status: KbStatus,
    principal: Principal,
    actor: AuditActor,
  ): Promise<void> {
    const row = await this.article(id);
    if (row.status === status) return;
    if (!canChangeStatus(row.status, status, principal.has('kb.publish'))) {
      throw new ForbiddenError();
    }
    await this.repo.setStatus(id, status, status === 'PUBLISHED' ? this.now() : null);
    await this.record(actor, 'kb.article.status', 'KbArticle', id, {
      title: row.title,
      from: row.status,
      to: status,
    });
  }

  async delete(id: string, actor: AuditActor): Promise<void> {
    const row = await this.article(id);
    await this.repo.softDelete(id, this.now());
    await this.record(actor, 'kb.article.deleted', 'KbArticle', id, { title: row.title });
  }

  async versions(id: string): Promise<KbVersion[]> {
    await this.article(id);
    return (await this.repo.versions(id)).map((v) => ({
      locale: v.locale,
      version: v.version,
      title: v.title,
      bodyHtml: v.bodyHtml,
      changeNote: v.changeNote,
      authorName: v.authorName,
      createdAt: v.createdAt.toISOString(),
    }));
  }

  async saveTranslation(
    id: string,
    locale: string,
    input: TranslationInput,
    principal: Principal,
  ): Promise<void> {
    const row = await this.article(id);
    if (locale === row.locale) throw new UnknownReferenceError('locale');
    this.checkLocale(locale);
    const before = (await this.repo.translations(id)).find((t) => t.locale === locale);
    const from = before?.status ?? 'DRAFT';
    if (!canChangeStatus(from, input.status, principal.has('kb.publish'))) {
      throw new ForbiddenError();
    }
    const text = { title: input.title, bodyHtml: sanitizeRichText(input.bodyHtml) };
    const changed = !before || text.title !== before.title || text.bodyHtml !== before.bodyHtml;
    const version = before ? before.version + (changed ? 1 : 0) : 1;
    await this.repo.saveTranslation(
      id,
      { locale, ...text, status: input.status, version },
      changed ? this.version(locale, version, text, input, principal) : null,
    );
  }

  async deleteTranslation(id: string, locale: string, principal: Principal): Promise<void> {
    await this.article(id);
    const before = (await this.repo.translations(id)).find((t) => t.locale === locale);
    if (!before) throw new NotFoundError();
    if (!WRITER_STATUSES.includes(before.status) && !principal.has('kb.publish')) {
      throw new ForbiddenError();
    }
    await this.repo.deleteTranslation(id, locale);
  }

  /**
   * FR-KB-3: an INTERNAL draft from a resolved or closed ticket the writer can read; the body is
   * the ticket description and the resolution note. Internal first, because tickets often carry
   * personal details; the writer edits and chooses the audience before review.
   */
  async fromTicket(ticketId: string, principal: Principal): Promise<{ id: string }> {
    const ticket = await this.tickets.get(ticketId, principal);
    if (ticket.status.category !== 'RESOLVED' && ticket.status.category !== 'CLOSED') {
      throw new AppError(409, 'ticket_not_resolved', 'The ticket is not resolved');
    }
    const note = ticket.resolutionNote
      ? `<hr><p>${escapeHtml(ticket.resolutionNote).replace(/\r?\n/g, '<br>')}</p>`
      : '';
    const id = await this.repo.create(
      {
        title: ticket.title,
        bodyHtml: sanitizeRichText(ticket.descriptionHtml + note) || '<p></p>',
        audience: 'INTERNAL',
        categoryId: null,
        reviewDueAt: null,
        tags: [],
        locale: await this.defaultLocale(),
        authorId: principal.userId,
        sourceTicketId: ticket.id,
      },
      ticket.number,
    );
    return { id };
  }

  // --- reading ---

  async read(
    query: z.infer<typeof kbReadQuerySchema>,
    principal: Principal,
  ): Promise<KbReadSummary[]> {
    const rows = await this.repo.readable({ ...query, audiences: audiencesOf(principal) });
    const texts = query.locale
      ? await this.repo.publishedTranslationsIn(
          rows.map((r) => r.id),
          query.locale,
        )
      : new Map<string, { title: string; bodyHtml: string }>();
    const view = rows.map((row) => {
      const text = texts.get(row.id);
      return {
        id: row.id,
        title: text?.title ?? row.title,
        excerpt: excerptOf(text?.bodyHtml ?? row.bodyHtml),
        locale: text ? (query.locale ?? row.locale) : row.locale,
        audience: row.audience,
        categoryId: row.categoryId,
      };
    });
    // The reader's language first (docs/07 §6); the order within each group is kept.
    return query.locale
      ? [
          ...view.filter((v) => v.locale === query.locale),
          ...view.filter((v) => v.locale !== query.locale),
        ]
      : view;
  }

  /** One published article for a reader; each read counts as a view. */
  async readOne(
    id: string,
    locale: string | undefined,
    principal: Principal,
  ): Promise<KbReadArticle> {
    const row = await this.readableArticle(id, principal);
    const text = locale
      ? (await this.repo.publishedTranslationsIn([id], locale)).get(id)
      : undefined;
    await this.repo.countView(id);
    return {
      id: row.id,
      title: text?.title ?? row.title,
      bodyHtml: text?.bodyHtml ?? row.bodyHtml,
      locale: text && locale ? locale : row.locale,
      audience: row.audience,
      categoryId: row.categoryId,
      tags: row.tags,
      updatedAt: row.updatedAt.toISOString(),
      helpfulCount: row.helpfulCount,
      notHelpfulCount: row.notHelpfulCount,
      myFeedback: await this.repo.myFeedback(id, principal.userId),
    };
  }

  async feedback(id: string, helpful: boolean, principal: Principal): Promise<void> {
    await this.readableArticle(id, principal);
    await this.repo.setFeedback(id, principal.userId, helpful);
  }

  // --- helpers ---

  private data(input: ArticleInput) {
    return {
      title: input.title,
      bodyHtml: sanitizeRichText(input.bodyHtml),
      audience: input.audience,
      categoryId: input.categoryId,
      reviewDueAt: input.reviewDueAt ? new Date(`${input.reviewDueAt}T00:00:00Z`) : null,
      tags: input.tags,
    };
  }

  private version(
    locale: string,
    version: number,
    text: { title: string; bodyHtml: string },
    input: { changeNote?: string | undefined },
    principal: Principal,
  ): VersionData {
    return {
      locale,
      version,
      title: text.title,
      bodyHtml: text.bodyHtml,
      changeNote: input.changeNote || null,
      authorId: principal.userId,
    };
  }

  private async article(id: string): Promise<ArticleRow> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    return row;
  }

  /** Published and of the reader's audience; anything else is 404. */
  private async readableArticle(id: string, principal: Principal): Promise<ArticleRow> {
    const row = await this.repo.find(id);
    if (row?.status !== 'PUBLISHED' || !audiencesOf(principal).includes(row.audience)) {
      throw new NotFoundError();
    }
    return row;
  }

  private async category(id: string): Promise<KbCategory> {
    const found = (await this.repo.listCategories()).find((c) => c.id === id);
    if (!found) throw new NotFoundError();
    return found;
  }

  private async checkCategory(id: string | null): Promise<void> {
    if (id && !(await this.repo.listCategories()).some((c) => c.id === id)) {
      throw new UnknownReferenceError('categoryId');
    }
  }

  private async checkCategoryName(name: string, self?: string): Promise<void> {
    const all = await this.repo.listCategories();
    if (all.some((c) => c.id !== self && c.name.toLowerCase() === name.toLowerCase())) {
      throw new ConflictError('name_taken', 'A category with this name exists');
    }
  }

  private checkLocale(locale: string): void {
    if (!this.locales().includes(locale)) throw new UnknownReferenceError('locale');
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string,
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

function audiencesOf(principal: Principal): KbAudience[] {
  return principal.has('kb.read.internal') ? ['PUBLIC', 'INTERNAL'] : ['PUBLIC'];
}

function summary(row: ArticleRow): KbArticleSummary {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    audience: row.audience,
    locale: row.locale,
    categoryId: row.categoryId,
    tags: row.tags,
    version: row.version,
    viewCount: row.viewCount,
    helpfulCount: row.helpfulCount,
    notHelpfulCount: row.notHelpfulCount,
    reviewDueAt: row.reviewDueAt?.toISOString().slice(0, 10) ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
