import {
  ACCESS_REVIEW_DECISIONS,
  type AccessReviewDecision,
  type AccessReviewItem,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Badge, ConfirmDialog, SelectField } from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { decideReviews, myReviewsQuery } from '@/lib/access-reviews';
import { t } from '@/lib/i18n';
import { DECISION } from '@/pages/agent/access-reviews';

// Portal → My access reviews (docs/11 §3.2): the reviewer keeps, removes or changes each access.

export function MyAccessReviewsPage(): React.JSX.Element {
  const items = useQuery(myReviewsQuery);
  if (!items.data) return <FormError error={items.error} />;
  const campaigns = [...new Set(items.data.map((i) => i.campaignId))];
  return (
    <section className="grid gap-6">
      <h1 className="text-xl font-semibold">{t('common:review.mine')}</h1>
      <p className="text-muted-foreground">{t('common:review.mineHelp')}</p>
      {campaigns.length === 0 ? (
        <p className="text-muted-foreground">{t('common:review.nothing')}</p>
      ) : (
        campaigns.map((id) => (
          <CampaignItems key={id} items={items.data.filter((i) => i.campaignId === id)} />
        ))
      )}
    </section>
  );
}

const open = (i: AccessReviewItem) => i.decision === null || i.decision === 'NOT_SURE';

function CampaignItems({ items }: { items: AccessReviewItem[] }) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const pending = items.filter(open);
  const keepAll = useMutation({
    mutationFn: () => decideReviews({ itemIds: pending.map((i) => i.id), decision: 'KEEP' }),
    onSuccess: () => {
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: ['my-access-reviews'] });
    },
  });
  const first = items[0];
  return (
    <div className="grid gap-3 rounded-lg border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">{first?.campaignName}</h2>
          <p className="text-sm text-muted-foreground">
            {t('common:review.dueBy', { date: first?.dueAt ?? '' })} ·{' '}
            {t('common:review.left', { count: pending.length })}
          </p>
        </div>
        {pending.length > 0 && (
          <Button
            variant="outline"
            onClick={() => {
              setConfirm(true);
            }}
          >
            {t('common:review.keepAll', { count: pending.length })}
          </Button>
        )}
      </div>
      <ul className="grid gap-3">
        {items.map((item) => (
          <ReviewItem key={item.id} item={item} />
        ))}
      </ul>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={t('common:review.keepAll', { count: pending.length })}
        description={t('common:review.keepAllConfirm', { count: pending.length })}
        confirmLabel={t('common:review.keepAll', { count: pending.length })}
        pending={keepAll.isPending}
        error={keepAll.error}
        onConfirm={() => {
          keepAll.mutate();
        }}
      >
        <ul className="max-h-64 list-disc overflow-auto pl-5 text-sm">
          {pending.map((i) => (
            <li key={i.id}>
              {i.system.name}: {i.user?.displayName ?? i.accountName} · {i.roleName}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

function ReviewItem({ item }: { item: AccessReviewItem }) {
  const queryClient = useQueryClient();
  const [decision, setDecision] = useState<AccessReviewDecision | ''>('');
  const [comment, setComment] = useState('');
  const save = useMutation({
    mutationFn: () => decideReviews({ itemIds: [item.id], decision: decision || 'KEEP', comment }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['my-access-reviews'] });
    },
  });
  const needsComment = decision === 'REMOVE' || decision === 'MODIFY';
  return (
    <li className="grid gap-2 border-t pt-3">
      <div>
        <span className="font-medium">{item.user?.displayName ?? item.accountName}</span>{' '}
        <span className="text-muted-foreground">
          · {item.system.name} · {item.accountName}
        </span>
        <div>
          {item.roleName}{' '}
          {item.isPrivileged ? <Badge tone="warn">{t('common:review.privileged')}</Badge> : null}
        </div>
      </div>
      {open(item) ? (
        <form
          className="grid gap-2 sm:grid-cols-[12rem_1fr_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <SelectField
            label={t('common:review.decisionLabel')}
            required
            value={decision}
            options={[
              ['', item.decision === 'NOT_SURE' ? DECISION.NOT_SURE() : t('common:review.choose')],
              ...ACCESS_REVIEW_DECISIONS.map((d) => [d, DECISION[d]()] as const),
            ]}
            onChange={(e) => {
              setDecision(e.target.value as AccessReviewDecision | '');
            }}
          />
          <Field
            label={needsComment ? t('common:review.commentRequired') : t('common:review.comment')}
            required={needsComment}
            maxLength={2000}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
          <Button type="submit" disabled={decision === '' || save.isPending}>
            {t('common:action.save')}
          </Button>
          <div className="sm:col-span-3">
            <FormError error={save.error} />
          </div>
        </form>
      ) : (
        <p className="text-sm">
          {item.decision ? DECISION[item.decision]() : ''}
          {item.comment ? ` · ${item.comment}` : ''}
          {item.followUpTicket ? ` · ${item.followUpTicket.number}` : ''}
        </p>
      )}
    </li>
  );
}
