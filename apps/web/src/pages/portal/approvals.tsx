import type { ApprovalStatus } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { DataTable, SelectField, formatDateTime, td, th } from '@/components/admin';
import { ApprovalCard, ApprovalStatusBadge, useApprovalRefresh } from '@/components/approvals';
import {
  approvalLinkQuery,
  approvalQuery,
  decideApproval,
  decideByLink,
  myApprovalsQuery,
} from '@/lib/approvals';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { ListState } from '@/pages/admin/org';

/** Portal → My approvals (FR-APR-2): requests waiting for my decision, or all I was asked. */
export function MyApprovalsPage(): React.JSX.Element {
  const timeZone = useSession().user.timeZone;
  const [status, setStatus] = useState<ApprovalStatus | ''>('PENDING');
  const list = useQuery(myApprovalsQuery(status === '' ? {} : { status }));
  const rows = list.data ?? [];
  return (
    <section className="grid gap-4">
      <h1 className="text-2xl font-semibold">{t('common:approval.mine')}</h1>
      <div className="max-w-xs">
        <SelectField
          label={t('common:approval.show')}
          value={status}
          onChange={(e) => {
            setStatus(e.target.value as ApprovalStatus | '');
          }}
          options={[
            ['PENDING', t('common:approval.status.PENDING')],
            ['', t('common:approval.all')],
          ]}
        />
      </div>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('common:approval.none')}
      >
        <DataTable label={t('common:approval.mine')}>
          <thead>
            <tr>
              <th className={th}>{t('common:approval.request')}</th>
              <th className={th}>{t('common:approval.requester')}</th>
              <th className={th}>{t('common:approval.asked')}</th>
              <th className={th}>{t('common:approval.statusLabel')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  <Link
                    to="/portal/approvals/$approvalId"
                    params={{ approvalId: row.id }}
                    className="underline-offset-4 hover:underline"
                  >
                    <span className="font-mono text-xs">{row.ticket.number}</span>{' '}
                    {row.ticket.title}
                  </Link>
                </td>
                <td className={td}>{row.requester.displayName}</td>
                <td className={td}>{formatDateTime(row.createdAt, timeZone)}</td>
                <td className={td}>
                  <ApprovalStatusBadge status={row.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}

export function ApprovalPage({ id }: { id: string }): React.JSX.Element {
  const approval = useQuery(approvalQuery(id));
  const refresh = useApprovalRefresh();
  return (
    <section className="grid gap-4">
      <Link to="/portal/approvals" className="text-sm underline-offset-4 hover:underline">
        {t('common:approval.back')}
      </Link>
      <ListState error={approval.error} pending={approval.isPending} empty={false} emptyText="">
        {approval.data && (
          <ApprovalCard
            approval={approval.data}
            decide={(input) => decideApproval(id, input)}
            onDecided={refresh}
          />
        )}
      </ListState>
    </section>
  );
}

/**
 * The emailed approve/reject link (ADR-009): the user signs in as usual first (this route needs
 * a session), and only the named approver may open or decide it.
 */
export function ApprovalLinkPage({ token }: { token: string }): React.JSX.Element {
  const approval = useQuery(approvalLinkQuery(token));
  const refresh = useApprovalRefresh();
  return (
    <section className="grid gap-4">
      <ListState error={approval.error} pending={approval.isPending} empty={false} emptyText="">
        {approval.data && (
          <ApprovalCard
            approval={approval.data}
            decide={(input) => decideByLink(token, input)}
            onDecided={refresh}
          />
        )}
      </ListState>
    </section>
  );
}
