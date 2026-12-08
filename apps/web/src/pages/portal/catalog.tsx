import { formAnswersSchema } from '@itdesk/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { CatalogForm, type RawAnswers } from '@/components/catalog-form';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { ApiError, apiSend } from '@/lib/api';
import { fieldErrors, portalCatalogQuery, portalItemQuery } from '@/lib/catalog';
import { i18n, t } from '@/lib/i18n';

// Portal → Request something (FR-PRT-3): services and their items, then the item's form.

export function CatalogBrowsePage(): React.JSX.Element {
  const catalog = useQuery(portalCatalogQuery(i18n.language));
  return (
    <div className="grid gap-6">
      <h1 className="text-2xl font-semibold">{t('common:catalog.title')}</h1>
      <FormError error={catalog.error} />
      {catalog.data?.length === 0 ? (
        <p className="text-muted-foreground">{t('common:catalog.empty')}</p>
      ) : null}
      {(catalog.data ?? []).map((group) => (
        <section key={group.service?.id ?? 'other'} className="grid gap-3">
          <div>
            <h2 className="text-lg font-semibold">
              {group.service?.name ?? t('common:catalog.other')}
            </h2>
            {group.service?.description ? (
              <p className="text-sm text-muted-foreground">{group.service.description}</p>
            ) : null}
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {group.items.map((item) => (
              <li key={item.id}>
                <Link
                  to="/portal/catalog/$itemId"
                  params={{ itemId: item.id }}
                  className="grid h-full gap-1 rounded-lg border p-4 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  <span className="font-medium">{item.name}</span>
                  {item.description ? (
                    <span className="text-sm text-muted-foreground">{item.description}</span>
                  ) : null}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function RequestItemPage({ id }: { id: string }): React.JSX.Element {
  const navigate = useNavigate();
  const item = useQuery(portalItemQuery(id, i18n.language));
  const [answers, setAnswers] = useState<RawAnswers>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const send = useMutation({
    mutationFn: () =>
      apiSend(
        'POST',
        `/api/v1/catalog/items/${id}/requests`,
        { answers },
        z.object({ id: z.string(), number: z.string() }),
      ),
    onSuccess: (created) => {
      void navigate({ to: '/portal/tickets/$ticketId', params: { ticketId: created.id } });
    },
    onError: (error) => {
      const issues = error instanceof ApiError ? error.extensions.issues : undefined;
      if (Array.isArray(issues)) setErrors(translated(fieldErrors(issues as Issue[])));
    },
  });

  if (!item.data) return <FormError error={item.error} />;
  const form = item.data.form;
  return (
    <div className="grid gap-4">
      <Link to="/portal/catalog" className="text-sm text-muted-foreground hover:underline">
        {t('common:catalog.back')}
      </Link>
      <div>
        <h1 className="text-2xl font-semibold">{item.data.name}</h1>
        {item.data.description ? (
          <p className="text-muted-foreground">{item.data.description}</p>
        ) : null}
      </div>
      <form
        noValidate
        className="grid gap-4 rounded-lg border p-6"
        onSubmit={(event) => {
          event.preventDefault();
          const checked = formAnswersSchema(form).safeParse(answers);
          if (!checked.success) {
            setErrors(translated(fieldErrors(checked.error.issues)));
            return;
          }
          setErrors({});
          send.mutate();
        }}
      >
        <CatalogForm form={form} answers={answers} errors={errors} onChange={setAnswers} />
        {Object.keys(errors).length === 0 ? <FormError error={send.error} /> : null}
        <div>
          <Button type="submit" disabled={send.isPending}>
            {t('common:catalog.submit')}
          </Button>
        </div>
      </form>
    </div>
  );
}

type Issue = { path: string; message: string };

/** Shared validation messages are English; the user sees a translated one per field. */
function translated(errors: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(errors).map(([key, message]) => [
      key,
      message === 'Required' ? t('common:catalog.required') : t('common:catalog.invalid'),
    ]),
  );
}
