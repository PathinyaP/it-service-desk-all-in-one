import {
  KB_AUDIENCE,
  KB_STATUS,
  type KbArticleDetail,
  type KbAudience,
  type KbCategory,
  type KbStatus,
  type KbTranslation,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import {
  deleteArticle,
  deleteTranslation,
  kbArticleQuery,
  kbArticlesQuery,
  kbCategoriesQuery,
  kbVersionsQuery,
  parseTags,
  saveArticle,
  saveTranslation,
  setArticleStatus,
} from '@/lib/kb';
import { languagesQuery } from '@/lib/languages';
import { useSession } from '@/lib/session';
import { isEmptyHtml } from '@/lib/tickets';
import { ListState, NewButton, RowActions, useCrud } from '@/pages/admin/org';

// Agent → Knowledge base (FR-KB): writers draft and send for review; publishers (`kb.publish`)
// publish, archive, delete and manage categories. Status rules are enforced by the API.

// Keys written out in full so `pnpm i18n:check` sees them.
const STATUS: Record<KbStatus, () => string> = {
  DRAFT: () => t('common:kb.status.DRAFT'),
  REVIEW: () => t('common:kb.status.REVIEW'),
  PUBLISHED: () => t('common:kb.status.PUBLISHED'),
  ARCHIVED: () => t('common:kb.status.ARCHIVED'),
};
const MOVE_TO: Record<KbStatus, () => string> = {
  DRAFT: () => t('common:kb.moveTo.DRAFT'),
  REVIEW: () => t('common:kb.moveTo.REVIEW'),
  PUBLISHED: () => t('common:kb.moveTo.PUBLISHED'),
  ARCHIVED: () => t('common:kb.moveTo.ARCHIVED'),
};
const AUDIENCE: Record<KbAudience, () => string> = {
  PUBLIC: () => t('common:kb.audience.PUBLIC'),
  INTERNAL: () => t('common:kb.audience.INTERNAL'),
};
const statusLabel = (s: KbStatus) => STATUS[s]();
const audienceLabel = (a: KbAudience) => AUDIENCE[a]();
const statusTone = (s: KbStatus) =>
  s === 'PUBLISHED' ? 'good' : s === 'REVIEW' ? 'warn' : 'neutral';

function useCanPublish(): boolean {
  return useSession().permissions.includes('kb.publish');
}

export function KbManagePage(): React.JSX.Element {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<KbStatus | ''>('');
  const [categoriesOpen, setCategoriesOpen] = useState(false);
  const canPublish = useCanPublish();
  const navigate = useNavigate();
  const list = useQuery(kbArticlesQuery({ search: search.trim(), status }));
  return (
    <section className="p-4">
      <PageHeader
        title={t('common:kb.title')}
        actions={
          <div className="flex gap-2">
            {canPublish && (
              <Button
                variant="outline"
                onClick={() => {
                  setCategoriesOpen(true);
                }}
              >
                {t('common:kb.categories')}
              </Button>
            )}
            <NewButton
              label={t('common:kb.new')}
              onClick={() => {
                void navigate({ to: '/agent/kb/$articleId', params: { articleId: 'new' } });
              }}
            />
          </div>
        }
      />
      <div className="mb-4 grid max-w-2xl gap-3 sm:grid-cols-2">
        <Field
          label={t('common:kb.search')}
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
        <SelectField
          label={t('common:kb.field.status')}
          value={status}
          options={[
            ['', t('common:kb.anyStatus')],
            ...KB_STATUS.map((s) => [s, statusLabel(s)] as const),
          ]}
          onChange={(event) => {
            setStatus(event.target.value as KbStatus | '');
          }}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:kb.none')}
      >
        <DataTable label={t('common:kb.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:kb.field.title')}</th>
              <th className={th}>{t('common:kb.field.status')}</th>
              <th className={th}>{t('common:kb.field.audience')}</th>
              <th className={th}>{t('common:kb.field.reviewDueAt')}</th>
              <th className={th}>{t('common:kb.views')}</th>
              <th className={th}>{t('common:kb.votes')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  <Link
                    to="/agent/kb/$articleId"
                    params={{ articleId: row.id }}
                    className="font-medium hover:underline"
                  >
                    {row.title}
                  </Link>
                </td>
                <td className={td}>
                  <Badge tone={statusTone(row.status)}>{statusLabel(row.status)}</Badge>
                </td>
                <td className={td}>{audienceLabel(row.audience)}</td>
                <td className={td}>{row.reviewDueAt ?? ''}</td>
                <td className={td}>{row.viewCount}</td>
                <td className={td}>
                  {t('common:kb.voteCounts', { yes: row.helpfulCount, no: row.notHelpfulCount })}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {categoriesOpen && (
        <CategoriesDialog
          onClose={() => {
            setCategoriesOpen(false);
          }}
        />
      )}
    </section>
  );
}

/** `id` is `new` for a new article. */
export function KbEditorPage({ id }: { id: string }): React.JSX.Element {
  const article = useQuery({ ...kbArticleQuery(id), enabled: id !== 'new' });
  if (id === 'new') return <ArticleForm article={null} />;
  if (!article.data) return <FormError error={article.error} />;
  return <ArticleForm key={article.data.updatedAt} article={article.data} />;
}

function ArticleForm({ article }: { article: KbArticleDetail | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canPublish = useCanPublish();
  const categories = useQuery(kbCategoriesQuery);
  const [title, setTitle] = useState(article?.title ?? '');
  const [body, setBody] = useState(article?.bodyHtml ?? '');
  const [audience, setAudience] = useState<KbAudience>(article?.audience ?? 'PUBLIC');
  const [categoryId, setCategoryId] = useState(article?.categoryId ?? '');
  const [tags, setTags] = useState(article?.tags.join(', ') ?? '');
  const [reviewDueAt, setReviewDueAt] = useState(article?.reviewDueAt ?? '');
  const [changeNote, setChangeNote] = useState('');
  const [deleting, setDeleting] = useState(false);
  const locked = article !== null && !canPublish && !['DRAFT', 'REVIEW'].includes(article.status);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ['kb-articles'] });
  const save = useMutation({
    mutationFn: () =>
      saveArticle(article?.id ?? null, {
        title,
        bodyHtml: isEmptyHtml(body) ? '' : body,
        audience,
        categoryId: categoryId || null,
        tags: parseTags(tags),
        reviewDueAt: reviewDueAt || null,
        ...(changeNote.trim() ? { changeNote: changeNote.trim() } : {}),
      }),
    onSuccess: async (savedId) => {
      setChangeNote('');
      await refresh();
      if (!article) void navigate({ to: '/agent/kb/$articleId', params: { articleId: savedId } });
    },
  });
  const move = useMutation({
    mutationFn: (status: KbStatus) => setArticleStatus(article?.id ?? '', status),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: () => deleteArticle(article?.id ?? ''),
    onSuccess: async () => {
      await refresh();
      void navigate({ to: '/agent/kb' });
    },
  });

  const moves: KbStatus[] = article
    ? KB_STATUS.filter(
        (s) =>
          s !== article.status &&
          (canPublish ||
            (['DRAFT', 'REVIEW'].includes(article.status) && ['DRAFT', 'REVIEW'].includes(s))),
      )
    : [];

  return (
    <section className="grid max-w-4xl gap-4 p-4">
      <Link to="/agent/kb" className="text-sm text-muted-foreground hover:underline">
        {t('common:kb.backToList')}
      </Link>
      <PageHeader
        title={article ? article.title : t('common:kb.new')}
        actions={
          article && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusTone(article.status)}>{statusLabel(article.status)}</Badge>
              {moves.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant="outline"
                  disabled={move.isPending}
                  onClick={() => {
                    move.mutate(s);
                  }}
                >
                  {MOVE_TO[s]()}
                </Button>
              ))}
              {canPublish && (
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    setDeleting(true);
                  }}
                >
                  {t('common:action.delete')}
                </Button>
              )}
            </div>
          )
        }
      />
      <FormError error={move.error} />
      {article?.sourceTicketId && (
        <p className="text-sm text-muted-foreground">{t('common:kb.fromTicketNote')}</p>
      )}
      {locked && <p className="text-sm text-muted-foreground">{t('common:kb.locked')}</p>}
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={locked} className="grid gap-4">
          <Field
            label={t('common:kb.field.title')}
            required
            maxLength={250}
            value={title}
            onChange={(event) => {
              setTitle(event.target.value);
            }}
          />
          <RichTextEditor
            value={body}
            onChange={setBody}
            ariaLabel={t('common:kb.field.body')}
            placeholder={t('common:kb.field.body')}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectField
              label={t('common:kb.field.audience')}
              hint={t('common:kb.audienceHint')}
              value={audience}
              options={KB_AUDIENCE.map((a) => [a, audienceLabel(a)] as const)}
              onChange={(event) => {
                setAudience(event.target.value as KbAudience);
              }}
            />
            <SelectField
              label={t('common:kb.category')}
              value={categoryId}
              options={[
                ['', t('common:kb.noCategory')],
                ...(categories.data ?? []).map((c) => [c.id, c.name] as const),
              ]}
              onChange={(event) => {
                setCategoryId(event.target.value);
              }}
            />
            <Field
              label={t('common:kb.field.tags')}
              hint={t('common:kb.tagsHint')}
              value={tags}
              onChange={(event) => {
                setTags(event.target.value);
              }}
            />
            <Field
              label={t('common:kb.field.reviewDueAt')}
              type="date"
              value={reviewDueAt}
              onChange={(event) => {
                setReviewDueAt(event.target.value);
              }}
            />
          </div>
          <Field
            label={t('common:kb.field.changeNote')}
            maxLength={450}
            value={changeNote}
            onChange={(event) => {
              setChangeNote(event.target.value);
            }}
          />
          <FormError error={save.error} />
          <div>
            <Button type="submit" disabled={save.isPending}>
              {t('common:kb.save')}
            </Button>
          </div>
        </fieldset>
      </form>
      {article && <Translations article={article} />}
      {article && <Versions id={article.id} />}
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title={t('common:kb.deleteTitle', { name: article?.title ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={remove.isPending}
        error={remove.error}
        onConfirm={() => {
          remove.mutate();
        }}
      />
    </section>
  );
}

function Translations({ article }: { article: KbArticleDetail }) {
  const languages = useQuery(languagesQuery);
  const [editing, setEditing] = useState<string | null>(null);
  const others = (languages.data?.languages ?? []).filter((l) => l.code !== article.locale);
  if (others.length === 0) return null;
  const byLocale = new Map(article.translations.map((tr) => [tr.locale, tr]));
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{t('common:kb.translations')}</h2>
      <ul className="grid gap-1 text-sm">
        {others.map((language) => {
          const tr = byLocale.get(language.code);
          return (
            <li key={language.code} className="flex flex-wrap items-center gap-2">
              <span className="min-w-32">{language.nativeName}</span>
              {tr ? (
                <Badge tone={statusTone(tr.status)}>{statusLabel(tr.status)}</Badge>
              ) : (
                <span className="text-muted-foreground">{t('common:kb.notTranslated')}</span>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(language.code);
                }}
              >
                {tr ? t('common:action.edit') : t('common:kb.translate')}
              </Button>
            </li>
          );
        })}
      </ul>
      {editing && (
        <TranslationDialog
          articleId={article.id}
          locale={editing}
          current={byLocale.get(editing) ?? null}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

function TranslationDialog({
  articleId,
  locale,
  current,
  onClose,
}: {
  articleId: string;
  locale: string;
  current: KbTranslation | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const canPublish = useCanPublish();
  const [title, setTitle] = useState(current?.title ?? '');
  const [body, setBody] = useState(current?.bodyHtml ?? '');
  const [status, setStatus] = useState<KbStatus>(current?.status ?? 'DRAFT');
  const done = async () => {
    await queryClient.invalidateQueries({ queryKey: ['kb-articles'] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () =>
      saveTranslation(articleId, locale, {
        title,
        bodyHtml: isEmptyHtml(body) ? '' : body,
        status,
      }),
    onSuccess: done,
  });
  const remove = useMutation({
    mutationFn: () => deleteTranslation(articleId, locale),
    onSuccess: done,
  });
  const statuses = canPublish ? KB_STATUS : (['DRAFT', 'REVIEW'] as const);
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:kb.translationTitle', { locale })}
      confirmLabel={t('common:kb.save')}
      pending={save.isPending}
      error={save.error ?? remove.error}
      onConfirm={() => {
        save.mutate();
      }}
    >
      <Field
        label={t('common:kb.field.title')}
        required
        maxLength={250}
        value={title}
        onChange={(event) => {
          setTitle(event.target.value);
        }}
      />
      <RichTextEditor value={body} onChange={setBody} ariaLabel={t('common:kb.field.body')} />
      <SelectField
        label={t('common:kb.field.status')}
        value={status}
        options={statuses.map((s) => [s, statusLabel(s)] as const)}
        onChange={(event) => {
          setStatus(event.target.value as KbStatus);
        }}
      />
      {current && (
        <div>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={remove.isPending}
            onClick={() => {
              remove.mutate();
            }}
          >
            {t('common:kb.removeTranslation')}
          </Button>
        </div>
      )}
    </ConfirmDialog>
  );
}

function Versions({ id }: { id: string }) {
  const versions = useQuery(kbVersionsQuery(id));
  return (
    <section className="grid gap-2">
      <h2 className="text-lg font-semibold">{t('common:kb.versions')}</h2>
      <FormError error={versions.error} />
      <ul className="grid gap-2 text-sm">
        {(versions.data ?? []).map((v) => (
          <li key={`${v.locale}-${String(v.version)}`}>
            <details className="rounded-md border p-2">
              <summary className="cursor-pointer">
                {t('common:kb.versionLine', {
                  version: v.version,
                  locale: v.locale,
                  author: v.authorName ?? '—',
                  when: new Date(v.createdAt).toLocaleString(),
                })}
                {v.changeNote ? ` · ${v.changeNote}` : ''}
              </summary>
              <p className="mt-2 font-medium">{v.title}</p>
              <div
                className="rich-text mt-1"
                // Sanitised on the server (core/html.ts).
                dangerouslySetInnerHTML={{ __html: v.bodyHtml }}
              />
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CategoriesDialog({ onClose }: { onClose: () => void }) {
  const list = useQuery(kbCategoriesQuery);
  const crud = useCrud<KbCategory>('kb-categories');
  const [name, setName] = useState('');
  const editing = crud.editing;
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={t('common:kb.categories')}
      confirmLabel={editing && editing !== 'new' ? t('common:kb.save') : t('common:kb.addCategory')}
      pending={crud.save.isPending}
      error={crud.save.error ?? crud.remove.error}
      onConfirm={() => {
        if (name.trim() === '') return;
        crud.save.mutate(
          { name, sortOrder: editing && editing !== 'new' ? editing.sortOrder : 0 },
          {
            onSuccess: () => {
              setName('');
            },
          },
        );
      }}
    >
      <ul className="grid gap-1 text-sm">
        {(list.data ?? []).map((c) => (
          <li key={c.id} className="flex items-center justify-between gap-2">
            <span>{c.name}</span>
            <RowActions
              name={c.name}
              onEdit={() => {
                crud.startEdit(c);
                setName(c.name);
              }}
              onDelete={() => {
                crud.remove.mutate(c.id);
              }}
            />
          </li>
        ))}
      </ul>
      <Field
        label={t('common:kb.categoryName')}
        maxLength={200}
        value={name}
        onChange={(event) => {
          setName(event.target.value);
        }}
      />
    </ConfirmDialog>
  );
}
