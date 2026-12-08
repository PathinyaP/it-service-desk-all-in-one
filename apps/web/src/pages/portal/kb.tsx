import type { KbReadSummary } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Badge, SelectField } from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { i18n, t } from '@/lib/i18n';
import { kbCategoriesQuery, kbReadArticleQuery, kbReadListQuery, sendFeedback } from '@/lib/kb';

// Portal → Knowledge base (FR-KB): search in every language, read, "was this helpful?".
// Agents read here too; they also see INTERNAL articles.

export function KbBrowsePage(): React.JSX.Element {
  const [term, setTerm] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const search = useDebounced(term.trim(), 300);
  const categories = useQuery(kbCategoriesQuery);
  const list = useQuery(
    kbReadListQuery({ search, categoryId: categoryId || undefined, locale: i18n.language }),
  );
  return (
    <div className="grid gap-4">
      <h1 className="text-2xl font-semibold">{t('common:kb.title')}</h1>
      <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
        <Field
          label={t('common:kb.search')}
          type="search"
          maxLength={200}
          value={term}
          onChange={(event) => {
            setTerm(event.target.value);
          }}
        />
        <SelectField
          label={t('common:kb.category')}
          value={categoryId}
          options={[
            ['', t('common:kb.allCategories')],
            ...(categories.data ?? []).map((c) => [c.id, c.name] as const),
          ]}
          onChange={(event) => {
            setCategoryId(event.target.value);
          }}
        />
      </div>
      {search === '' && <h2 className="text-lg font-semibold">{t('common:kb.popular')}</h2>}
      <FormError error={list.error} />
      {list.data?.length === 0 && <p className="text-muted-foreground">{t('common:kb.none')}</p>}
      <ArticleList articles={list.data ?? []} />
    </div>
  );
}

/** Most read articles (portal home). */
export function KbPopular(): React.JSX.Element | null {
  const list = useQuery(kbReadListQuery({ locale: i18n.language, limit: 5 }));
  if (!list.data?.length) return null;
  return (
    <section className="grid gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{t('common:kb.popular')}</h2>
        <Link to="/portal/kb" className="text-sm hover:underline">
          {t('common:kb.all')}
        </Link>
      </div>
      <ArticleList articles={list.data} />
    </section>
  );
}

/**
 * Articles that may answer the problem being typed (answer first, form second: docs/05 §1).
 * They open in a new tab so the half-written report stays.
 */
export function KbSuggestions({ text }: { text: string }): React.JSX.Element | null {
  const search = useDebounced(text.trim(), 400);
  const list = useQuery({
    ...kbReadListQuery({ search, locale: i18n.language, limit: 3 }),
    enabled: search.length >= 3,
  });
  if (search.length < 3 || !list.data?.length) return null;
  return (
    <aside className="grid gap-2 rounded-md border bg-muted/40 p-3" aria-live="polite">
      <p className="text-sm font-medium">{t('common:kb.suggestions')}</p>
      <ul className="grid gap-1 text-sm">
        {list.data.map((article) => (
          <li key={article.id}>
            <a
              href={`/portal/kb/${article.id}`}
              target="_blank"
              rel="noreferrer"
              className="underline-offset-2 hover:underline"
            >
              {article.title}
            </a>
          </li>
        ))}
      </ul>
    </aside>
  );
}

export function KbArticlePage({ id }: { id: string }): React.JSX.Element {
  const queryClient = useQueryClient();
  const article = useQuery(kbReadArticleQuery(id, i18n.language));
  const vote = useMutation({
    mutationFn: (helpful: boolean) => sendFeedback(id, helpful),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['kb', 'read', id] });
    },
  });
  if (!article.data) return <FormError error={article.error} />;
  const data = article.data;
  return (
    <article className="grid gap-4">
      <Link to="/portal/kb" className="text-sm text-muted-foreground hover:underline">
        {t('common:kb.back')}
      </Link>
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold">{data.title}</h1>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {t('common:kb.updated', { when: new Date(data.updatedAt).toLocaleDateString() })}
          {data.audience === 'INTERNAL' && <Badge tone="warn">{t('common:kb.internal')}</Badge>}
          {data.tags.map((tag) => (
            <Badge key={tag}>{tag}</Badge>
          ))}
        </p>
      </header>
      <div
        className="rich-text rounded-md border p-4"
        // Sanitised on the server (core/html.ts).
        dangerouslySetInnerHTML={{ __html: data.bodyHtml }}
      />
      <section className="grid gap-2 rounded-md border p-4">
        <p className="font-medium">{t('common:kb.helpful')}</p>
        <div className="flex flex-wrap items-center gap-2">
          {([true, false] as const).map((helpful) => (
            <Button
              key={String(helpful)}
              size="sm"
              variant={data.myFeedback === helpful ? 'default' : 'outline'}
              aria-pressed={data.myFeedback === helpful}
              disabled={vote.isPending}
              onClick={() => {
                vote.mutate(helpful);
              }}
            >
              {helpful ? t('common:kb.yes') : t('common:kb.no')}
            </Button>
          ))}
          {data.myFeedback !== null && (
            <span className="text-sm text-muted-foreground">{t('common:kb.thanks')}</span>
          )}
        </div>
        <FormError error={vote.error} />
        {data.myFeedback === false && (
          <p className="text-sm">
            <Link to="/portal/new" className="underline">
              {t('common:kb.stillStuck')}
            </Link>
          </p>
        )}
      </section>
    </article>
  );
}

function ArticleList({ articles }: { articles: readonly KbReadSummary[] }) {
  return (
    <ul className="grid gap-3">
      {articles.map((article) => (
        <li key={article.id}>
          <Link
            to="/portal/kb/$articleId"
            params={{ articleId: article.id }}
            className="grid gap-1 rounded-lg border p-4 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="font-medium">{article.title}</span>
            <span className="text-sm text-muted-foreground">{article.excerpt}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** `value` once it has not changed for `ms` (fewer requests while typing). */
function useDebounced(value: string, ms: number): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value);
    }, ms);
    return () => {
      clearTimeout(timer);
    };
  }, [value, ms]);
  return settled;
}
