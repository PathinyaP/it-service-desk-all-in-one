import { BaseRepository, notDeleted, type DbTx } from '@itdesk/db';
import type { KbAudience, KbCategory, KbStatus } from '@itdesk/shared';

export interface ArticleRow {
  id: string;
  title: string;
  bodyHtml: string;
  status: KbStatus;
  audience: KbAudience;
  locale: string;
  categoryId: string | null;
  version: number;
  authorId: string | null;
  sourceTicketId: string | null;
  publishedAt: Date | null;
  reviewDueAt: Date | null;
  viewCount: number;
  helpfulCount: number;
  notHelpfulCount: number;
  updatedAt: Date;
  tags: string[];
}

export interface TranslationRow {
  locale: string;
  title: string;
  bodyHtml: string;
  status: KbStatus;
  version: number;
  updatedAt: Date;
}

/** Base text and metadata a writer saves. */
export interface ArticleData {
  title: string;
  bodyHtml: string;
  audience: KbAudience;
  categoryId: string | null;
  reviewDueAt: Date | null;
  tags: readonly string[];
}

/** A snapshot for the version history. */
export interface VersionData {
  locale: string;
  version: number;
  title: string;
  bodyHtml: string;
  changeNote: string | null;
  authorId: string | null;
}

export interface ListFilter {
  search?: string | undefined;
  status?: KbStatus | undefined;
  audience?: KbAudience | undefined;
  categoryId?: string | undefined;
}

export interface ReadFilter {
  audiences: readonly KbAudience[];
  search?: string | undefined;
  categoryId?: string | undefined;
  tag?: string | undefined;
  limit: number;
}

const articleSelect = {
  id: true,
  title: true,
  bodyHtml: true,
  status: true,
  audience: true,
  locale: true,
  categoryId: true,
  version: true,
  authorId: true,
  sourceTicketId: true,
  publishedAt: true,
  reviewDueAt: true,
  viewCount: true,
  helpfulCount: true,
  notHelpfulCount: true,
  updatedAt: true,
  tags: { select: { tag: { select: { name: true } } } },
} as const;

type SelectedArticle = Omit<ArticleRow, 'tags' | 'status' | 'audience'> & {
  status: string;
  audience: string;
  tags: { tag: { name: string } }[];
};

/** Knowledge base: categories, articles with tags, translations, versions and feedback. */
export class KbRepository extends BaseRepository {
  // --- categories ---

  listCategories(): Promise<KbCategory[]> {
    return this.db.kbCategory.findMany({
      where: notDeleted,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, sortOrder: true },
    });
  }

  async createCategory(data: { name: string; sortOrder: number }): Promise<string> {
    const id = this.newId();
    await this.db.kbCategory.create({ data: { id, ...data } });
    return id;
  }

  async updateCategory(id: string, data: { name: string; sortOrder: number }): Promise<void> {
    await this.db.kbCategory.update({ where: { id }, data });
  }

  async deleteCategory(id: string, at: Date): Promise<void> {
    await this.db.kbCategory.update({ where: { id }, data: { deletedAt: at } });
  }

  async categoryInUse(id: string): Promise<boolean> {
    return (await this.db.kbArticle.count({ where: { categoryId: id, ...notDeleted } })) > 0;
  }

  // --- articles ---

  async list(filter: ListFilter): Promise<ArticleRow[]> {
    const rows = await this.db.kbArticle.findMany({
      where: {
        ...notDeleted,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.audience ? { audience: filter.audience } : {}),
        ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
        ...(filter.search ? this.search(['title', 'bodyHtml'], filter.search) : {}),
      },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 500,
      select: articleSelect,
    });
    return rows.map(toArticle);
  }

  async find(id: string): Promise<ArticleRow | null> {
    const row = await this.db.kbArticle.findFirst({
      where: { id, ...notDeleted },
      select: articleSelect,
    });
    return row ? toArticle(row) : null;
  }

  async translations(id: string): Promise<TranslationRow[]> {
    const rows = await this.db.kbTranslation.findMany({
      where: { articleId: id },
      orderBy: { locale: 'asc' },
      select: {
        locale: true,
        title: true,
        bodyHtml: true,
        status: true,
        version: true,
        updatedAt: true,
      },
    });
    return rows.map((r) => ({ ...r, status: r.status as KbStatus }));
  }

  /** New DRAFT article with its first version. */
  async create(
    data: ArticleData & { locale: string; authorId: string; sourceTicketId: string | null },
    changeNote: string | null,
  ): Promise<string> {
    const id = this.newId();
    const { tags, ...columns } = data;
    await this.transaction(async (tx) => {
      // shortcut: slug = id (URLs use ids); readable slugs need a design for non-Latin titles.
      await tx.kbArticle.create({ data: { id, slug: id, ownerId: data.authorId, ...columns } });
      await this.addVersion(tx, id, {
        locale: data.locale,
        version: 1,
        title: data.title,
        bodyHtml: data.bodyHtml,
        changeNote,
        authorId: data.authorId,
      });
      await this.setTags(tx, id, tags);
    });
    return id;
  }

  /** Saves the base text; `version` is set when the title or body changed. */
  async update(id: string, data: ArticleData, version: VersionData | null): Promise<void> {
    const { tags, ...columns } = data;
    await this.transaction(async (tx) => {
      await tx.kbArticle.update({
        where: { id },
        data: { ...columns, ...(version ? { version: version.version } : {}) },
      });
      if (version) await this.addVersion(tx, id, version);
      await this.setTags(tx, id, tags);
    });
  }

  async setStatus(id: string, status: KbStatus, publishedAt: Date | null): Promise<void> {
    await this.db.kbArticle.update({
      where: { id },
      data: { status, ...(publishedAt ? { publishedAt } : {}) },
    });
  }

  async softDelete(id: string, at: Date): Promise<void> {
    await this.db.kbArticle.update({ where: { id }, data: { deletedAt: at } });
  }

  async versions(
    id: string,
  ): Promise<(VersionData & { createdAt: Date; authorName: string | null })[]> {
    const rows = await this.db.kbArticleVersion.findMany({
      where: { articleId: id },
      orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
      take: 200,
    });
    const authorIds = [...new Set(rows.flatMap((r) => (r.authorId ? [r.authorId] : [])))];
    const users = await this.db.user.findMany({
      where: { id: { in: authorIds } },
      select: { id: true, displayName: true },
    });
    const names = new Map(users.map((u) => [u.id, u.displayName]));
    return rows.map((r) => ({
      locale: r.locale,
      version: r.version,
      title: r.title,
      bodyHtml: r.bodyHtml,
      changeNote: r.changeNote,
      authorId: r.authorId,
      authorName: r.authorId ? (names.get(r.authorId) ?? null) : null,
      createdAt: r.createdAt,
    }));
  }

  async saveTranslation(
    id: string,
    text: { locale: string; title: string; bodyHtml: string; status: KbStatus; version: number },
    version: VersionData | null,
  ): Promise<void> {
    const { locale, ...data } = text;
    await this.transaction(async (tx) => {
      await tx.kbTranslation.upsert({
        where: { articleId_locale: { articleId: id, locale } },
        create: { id: this.newId(), articleId: id, locale, ...data },
        update: data,
      });
      if (version) await this.addVersion(tx, id, version);
    });
  }

  async deleteTranslation(id: string, locale: string): Promise<void> {
    await this.db.kbTranslation.deleteMany({ where: { articleId: id, locale } });
  }

  // --- reading ---

  /**
   * Published articles of the given audiences, most viewed first. The search matches the base
   * text and published translations (substring, so Thai works without word breaks: docs/07 §6).
   */
  async readable(filter: ReadFilter): Promise<ArticleRow[]> {
    const term = filter.search;
    const rows = await this.db.kbArticle.findMany({
      where: {
        ...notDeleted,
        status: 'PUBLISHED',
        audience: { in: [...filter.audiences] },
        ...(filter.categoryId ? { categoryId: filter.categoryId } : {}),
        ...(filter.tag
          ? { tags: { some: { tag: { nameNormalized: filter.tag.toLowerCase() } } } }
          : {}),
        ...(term
          ? {
              OR: [
                ...this.search(['title', 'bodyHtml'], term).OR,
                {
                  translations: {
                    some: { status: 'PUBLISHED', ...this.search(['title', 'bodyHtml'], term) },
                  },
                },
              ],
            }
          : {}),
      },
      orderBy: [{ viewCount: 'desc' }, { updatedAt: 'desc' }, { id: 'asc' }],
      take: filter.limit,
      select: articleSelect,
    });
    return rows.map(toArticle);
  }

  /** Published translations in `locale` of the given articles. */
  async publishedTranslationsIn(
    ids: readonly string[],
    locale: string,
  ): Promise<Map<string, { title: string; bodyHtml: string }>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.kbTranslation.findMany({
      where: { articleId: { in: [...ids] }, locale, status: 'PUBLISHED' },
      select: { articleId: true, title: true, bodyHtml: true },
    });
    return new Map(rows.map((r) => [r.articleId, { title: r.title, bodyHtml: r.bodyHtml }]));
  }

  async countView(id: string): Promise<void> {
    await this.db.kbArticle.update({ where: { id }, data: { viewCount: { increment: 1 } } });
  }

  async myFeedback(id: string, userId: string): Promise<boolean | null> {
    const row = await this.db.kbFeedback.findFirst({
      where: { articleId: id, userId },
      select: { helpful: true },
    });
    return row?.helpful ?? null;
  }

  /** One vote per user: a new vote replaces the old one; the counters are recounted. */
  async setFeedback(id: string, userId: string, helpful: boolean): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.kbFeedback.deleteMany({ where: { articleId: id, userId } });
      await tx.kbFeedback.create({ data: { id: this.newId(), articleId: id, userId, helpful } });
      const [yes, no] = await Promise.all([
        tx.kbFeedback.count({ where: { articleId: id, helpful: true } }),
        tx.kbFeedback.count({ where: { articleId: id, helpful: false } }),
      ]);
      await tx.kbArticle.update({
        where: { id },
        data: { helpfulCount: yes, notHelpfulCount: no },
      });
    });
  }

  // --- helpers ---

  private async addVersion(tx: DbTx, articleId: string, data: VersionData): Promise<void> {
    await tx.kbArticleVersion.create({ data: { id: this.newId(), articleId, ...data } });
  }

  private async setTags(tx: DbTx, articleId: string, names: readonly string[]): Promise<void> {
    await tx.kbArticleTag.deleteMany({ where: { articleId } });
    for (const name of names) {
      const nameNormalized = name.toLowerCase();
      const tag = await tx.tag.upsert({
        where: { nameNormalized },
        create: { id: this.newId(), name, nameNormalized },
        update: {},
        select: { id: true },
      });
      await tx.kbArticleTag.create({ data: { articleId, tagId: tag.id } });
    }
  }
}

function toArticle(row: SelectedArticle): ArticleRow {
  return {
    ...row,
    // Written only through the shared schemas, so the values are always known ones.
    status: row.status as KbStatus,
    audience: row.audience as KbAudience,
    tags: row.tags.map((t) => t.tag.name).sort((a, b) => a.localeCompare(b)),
  };
}
