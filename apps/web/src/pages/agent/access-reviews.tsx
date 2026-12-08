import {
  ACCESS_REVIEWER_RULES,
  type AccessReviewDecision,
  type AccessReviewDetail,
  type AccessReviewInput,
  type AccessReviewStatus,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { Download, Printer } from 'lucide-react';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  UserPicker,
  formatDateTime,
  td,
  th,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { systemsQuery } from '@/lib/access';
import {
  evidenceUrl,
  reviewAction,
  reviewQuery,
  reviewsQuery,
  saveReview,
} from '@/lib/access-reviews';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ListState, NewButton } from '@/pages/admin/org';

// Agent → Access reviews (docs/11 §3.2, FR-AUD-8): campaigns, progress, evidence pack.

// Keys written out in full so `pnpm i18n:check` sees them.
export const REVIEW_STATUS: Record<AccessReviewStatus, () => string> = {
  DRAFT: () => t('common:review.status.DRAFT'),
  OPEN: () => t('common:review.status.OPEN'),
  CLOSED: () => t('common:review.status.CLOSED'),
  CANCELLED: () => t('common:review.status.CANCELLED'),
};
const STATUS_TONE = {
  DRAFT: 'neutral',
  OPEN: 'warn',
  CLOSED: 'good',
  CANCELLED: 'neutral',
} as const;
const RULE: Record<(typeof ACCESS_REVIEWER_RULES)[number], () => string> = {
  SYSTEM_OWNER: () => t('common:review.rule.SYSTEM_OWNER'),
  USER_MANAGER: () => t('common:review.rule.USER_MANAGER'),
  NAMED: () => t('common:review.rule.NAMED'),
};
export const DECISION: Record<AccessReviewDecision, () => string> = {
  KEEP: () => t('common:review.decision.KEEP'),
  REMOVE: () => t('common:review.decision.REMOVE'),
  MODIFY: () => t('common:review.decision.MODIFY'),
  NOT_SURE: () => t('common:review.decision.NOT_SURE'),
};
const DECISION_TONE = { KEEP: 'good', REMOVE: 'bad', MODIFY: 'warn', NOT_SURE: 'neutral' } as const;

export function AccessReviewsPage(): React.JSX.Element {
  const navigate = useNavigate();
  const canManage = useSession().permissions.includes('audit.review.manage');
  const list = useQuery(reviewsQuery);
  return (
    <section className="grid gap-4 p-4">
      <PageHeader
        title={t('common:review.title')}
        actions={
          canManage && (
            <NewButton
              label={t('common:review.new')}
              onClick={() => {
                void navigate({
                  to: '/agent/access-reviews/$reviewId',
                  params: { reviewId: 'new' },
                });
              }}
            />
          )
        }
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={(list.data?.length ?? 0) === 0}
        emptyText={t('common:review.none')}
      >
        <DataTable label={t('common:review.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:review.field.name')}</th>
              <th className={th}>{t('common:review.field.status')}</th>
              <th className={th}>{t('common:review.field.dueAt')}</th>
              <th className={th}>{t('common:review.progress')}</th>
            </tr>
          </thead>
          <tbody>
            {(list.data ?? []).map((c) => (
              <tr key={c.id}>
                <td className={td}>
                  <Link
                    to="/agent/access-reviews/$reviewId"
                    params={{ reviewId: c.id }}
                    className="font-medium hover:underline"
                  >
                    {c.name}
                  </Link>
                </td>
                <td className={td}>
                  <Badge tone={STATUS_TONE[c.status]}>{REVIEW_STATUS[c.status]()}</Badge>
                </td>
                <td className={td}>{c.dueAt}</td>
                <td className={td}>
                  {t('common:review.progressText', {
                    decided: c.totals.decided,
                    items: c.totals.items,
                    open: c.totals.openFollowUps,
                  })}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}

export function AccessReviewPage({ id }: { id: string }): React.JSX.Element {
  const review = useQuery({ ...reviewQuery(id), enabled: id !== 'new' });
  if (id === 'new') return <ReviewForm review={null} />;
  if (!review.data) return <FormError error={review.error} />;
  return review.data.status === 'DRAFT' ? (
    <ReviewForm key={review.data.id} review={review.data} />
  ) : (
    <ReviewDetail review={review.data} />
  );
}

function ReviewForm({ review }: { review: AccessReviewDetail | null }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const canManage = useSession().permissions.includes('audit.review.manage');
  const systems = useQuery(systemsQuery({ status: 'ACTIVE' }));
  const [form, setForm] = useState<AccessReviewInput>({
    name: review?.name ?? '',
    scope: review?.scope ?? { systemIds: [], privilegedOnly: false },
    reviewerRule: review?.reviewerRule ?? 'SYSTEM_OWNER',
    dueAt: review?.dueAt ?? '',
  });
  const [reviewer, setReviewer] = useState<PickedUser | null>(review?.reviewer ?? null);
  const [confirm, setConfirm] = useState<'start' | 'cancel' | null>(null);
  const scope = {
    systemIds: form.scope?.systemIds ?? [],
    privilegedOnly: form.scope?.privilegedOnly ?? false,
  };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['access-reviews'] });
  const save = useMutation({
    mutationFn: () => saveReview(review?.id ?? null, { ...form, reviewerId: reviewer?.id ?? null }),
    onSuccess: (savedId) => {
      void refresh();
      if (!review)
        void navigate({ to: '/agent/access-reviews/$reviewId', params: { reviewId: savedId } });
    },
  });
  const act = useMutation({
    mutationFn: (action: 'start' | 'cancel') => reviewAction(review?.id ?? '', action),
    onSuccess: () => {
      setConfirm(null);
      void refresh();
    },
  });
  return (
    <section className="grid max-w-4xl gap-4 p-4">
      <Link to="/agent/access-reviews" className="text-sm text-muted-foreground hover:underline">
        {t('common:review.back')}
      </Link>
      <PageHeader
        title={review ? review.name : t('common:review.new')}
        actions={
          review &&
          canManage && (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setConfirm('cancel');
                }}
              >
                {t('common:review.cancel')}
              </Button>
              <Button
                onClick={() => {
                  setConfirm('start');
                }}
              >
                {t('common:review.start')}
              </Button>
            </>
          )
        }
      />
      <p className="max-w-3xl text-muted-foreground">{t('common:review.description')}</p>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <fieldset disabled={!canManage} className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('common:review.field.name')}
            required
            maxLength={200}
            value={form.name}
            onChange={(e) => {
              setForm((f) => ({ ...f, name: e.target.value }));
            }}
          />
          <Field
            label={t('common:review.field.dueAt')}
            type="date"
            required
            value={form.dueAt}
            onChange={(e) => {
              setForm((f) => ({ ...f, dueAt: e.target.value }));
            }}
          />
          <SelectField
            label={t('common:review.field.rule')}
            value={form.reviewerRule ?? 'SYSTEM_OWNER'}
            options={ACCESS_REVIEWER_RULES.map((r) => [r, RULE[r]()] as const)}
            onChange={(e) => {
              setForm((f) => ({
                ...f,
                reviewerRule: e.target.value as AccessReviewInput['reviewerRule'],
              }));
            }}
          />
          <UserPicker
            label={
              form.reviewerRule === 'NAMED'
                ? t('common:review.field.reviewer')
                : t('common:review.field.fallback')
            }
            hint={form.reviewerRule === 'NAMED' ? undefined : t('common:review.field.fallbackHint')}
            value={reviewer}
            onChange={setReviewer}
          />
        </fieldset>
        <fieldset disabled={!canManage} className="grid gap-2">
          <legend className="mb-2 font-medium">{t('common:review.field.systems')}</legend>
          <p className="text-sm text-muted-foreground">{t('common:review.field.systemsHint')}</p>
          <div className="grid gap-1 sm:grid-cols-2">
            {(systems.data ?? []).map((s) => (
              <CheckboxField
                key={s.id}
                label={`${s.code} · ${s.name}`}
                checked={scope.systemIds.includes(s.id)}
                onChange={(e) => {
                  const systemIds = e.target.checked
                    ? [...scope.systemIds, s.id]
                    : scope.systemIds.filter((x) => x !== s.id);
                  setForm((f) => ({ ...f, scope: { ...scope, systemIds } }));
                }}
              />
            ))}
          </div>
          <CheckboxField
            label={t('common:review.field.privilegedOnly')}
            checked={scope.privilegedOnly}
            onChange={(e) => {
              setForm((f) => ({ ...f, scope: { ...scope, privilegedOnly: e.target.checked } }));
            }}
          />
        </fieldset>
        <FormError error={save.error} />
        {canManage && (
          <div>
            <Button type="submit" disabled={save.isPending}>
              {t('common:action.save')}
            </Button>
          </div>
        )}
      </form>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={confirm === 'start' ? t('common:review.start') : t('common:review.cancel')}
        description={
          confirm === 'start' ? t('common:review.startConfirm') : t('common:review.cancelConfirm')
        }
        confirmLabel={confirm === 'start' ? t('common:review.start') : t('common:review.cancel')}
        destructive={confirm === 'cancel'}
        pending={act.isPending}
        error={act.error}
        onConfirm={() => {
          if (confirm) act.mutate(confirm);
        }}
      />
    </section>
  );
}

function ReviewDetail({ review }: { review: AccessReviewDetail }) {
  const queryClient = useQueryClient();
  const session = useSession();
  const canManage = session.permissions.includes('audit.review.manage');
  const [confirm, setConfirm] = useState<'close' | 'cancel' | null>(null);
  const act = useMutation({
    mutationFn: (action: 'close' | 'cancel') => reviewAction(review.id, action),
    onSuccess: () => {
      setConfirm(null);
      void queryClient.invalidateQueries({ queryKey: ['access-reviews'] });
    },
  });
  const tz = session.user.timeZone;
  return (
    <section className="grid gap-4 p-4">
      <Link
        to="/agent/access-reviews"
        className="text-sm text-muted-foreground hover:underline print:hidden"
      >
        {t('common:review.back')}
      </Link>
      <PageHeader
        title={review.name}
        actions={
          <div className="flex flex-wrap gap-2 print:hidden">
            <Button variant="outline" asChild>
              <a href={evidenceUrl(review.id)} download>
                <Download aria-hidden="true" />
                {t('common:review.evidenceXlsx')}
              </a>
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                window.print();
              }}
            >
              <Printer aria-hidden="true" />
              {t('common:review.print')}
            </Button>
            {canManage && review.status === 'OPEN' && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    setConfirm('cancel');
                  }}
                >
                  {t('common:review.cancel')}
                </Button>
                <Button
                  onClick={() => {
                    setConfirm('close');
                  }}
                >
                  {t('common:review.close')}
                </Button>
              </>
            )}
          </div>
        }
      />
      <dl className="grid max-w-3xl grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t('common:review.field.status')}</dt>
        <dd>
          <Badge tone={STATUS_TONE[review.status]}>{REVIEW_STATUS[review.status]()}</Badge>
        </dd>
        <dt className="text-muted-foreground">{t('common:review.field.rule')}</dt>
        <dd>
          {RULE[review.reviewerRule]()}
          {review.reviewer ? ` · ${review.reviewer.displayName}` : ''}
        </dd>
        <dt className="text-muted-foreground">{t('common:review.field.privilegedOnly')}</dt>
        <dd>{review.scope.privilegedOnly ? t('common:review.yes') : t('common:review.no')}</dd>
        <dt className="text-muted-foreground">{t('common:review.started')}</dt>
        <dd>{formatDateTime(review.startAt, tz)}</dd>
        <dt className="text-muted-foreground">{t('common:review.field.dueAt')}</dt>
        <dd>{review.dueAt}</dd>
        <dt className="text-muted-foreground">{t('common:review.closed')}</dt>
        <dd>{review.closedAt ? formatDateTime(review.closedAt, tz) : ''}</dd>
        <dt className="text-muted-foreground">{t('common:review.progress')}</dt>
        <dd>
          {t('common:review.progressText', {
            decided: review.totals.decided,
            items: review.totals.items,
            open: review.totals.openFollowUps,
          })}
        </dd>
      </dl>
      <DataTable label={t('common:review.items')}>
        <thead>
          <tr>
            <th className={th}>{t('common:review.system')}</th>
            <th className={th}>{t('common:review.user')}</th>
            <th className={th}>{t('common:review.role')}</th>
            <th className={th}>{t('common:review.reviewer')}</th>
            <th className={th}>{t('common:review.decisionLabel')}</th>
            <th className={th}>{t('common:review.followUp')}</th>
          </tr>
        </thead>
        <tbody>
          {review.items.map((i) => (
            <tr key={i.id}>
              <td className={td}>
                {i.system.name}
                <span className="block text-xs text-muted-foreground">{i.accountName}</span>
              </td>
              <td className={td}>{i.user?.displayName ?? ''}</td>
              <td className={td}>
                {i.roleName}{' '}
                {i.isPrivileged ? <Badge tone="warn">{t('common:review.privileged')}</Badge> : null}
              </td>
              <td className={td}>{i.reviewer.displayName}</td>
              <td className={td}>
                {i.decision ? (
                  <Badge tone={DECISION_TONE[i.decision]}>{DECISION[i.decision]()}</Badge>
                ) : (
                  <span className="text-muted-foreground">{t('common:review.pending')}</span>
                )}
                {i.comment ? <span className="block text-xs">{i.comment}</span> : null}
                {i.decidedAt ? (
                  <span className="block text-xs text-muted-foreground">
                    {formatDateTime(i.decidedAt, tz)}
                  </span>
                ) : null}
              </td>
              <td className={td}>
                {i.followUpTicket ? (
                  <>
                    <Link
                      to="/agent/tickets"
                      search={{ view: 'all', id: i.followUpTicket.id }}
                      className="font-mono text-xs hover:underline"
                    >
                      {i.followUpTicket.number}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {i.followUpTicket.statusCategory}
                      {i.followUpTicket.resolvedAt
                        ? ` · ${formatDateTime(i.followUpTicket.resolvedAt, tz)}`
                        : ''}
                    </span>
                  </>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
        title={confirm === 'close' ? t('common:review.close') : t('common:review.cancel')}
        description={
          confirm === 'close' ? t('common:review.closeConfirm') : t('common:review.cancelConfirm')
        }
        confirmLabel={confirm === 'close' ? t('common:review.close') : t('common:review.cancel')}
        destructive={confirm === 'cancel'}
        pending={act.isPending}
        error={act.error}
        onConfirm={() => {
          if (confirm) act.mutate(confirm);
        }}
      />
    </section>
  );
}
