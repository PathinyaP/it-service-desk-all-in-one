import { INBOUND_STATUSES, type InboundStatus } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import {
  Badge,
  DataTable,
  formatDateTime,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { acceptInbound, discardInbound, inboundQuery } from '@/lib/mail';
import { useSession } from '@/lib/session';
import { ListState } from '@/pages/admin/org';

// Agent → Received mail (docs/04-workflows.md §5): held mail to accept or discard, and the log.

const TONE: Record<InboundStatus, 'good' | 'bad' | 'warn' | 'neutral'> = {
  PROCESSED: 'good',
  FAILED: 'bad',
  HELD: 'warn',
  IGNORED: 'neutral',
  RECEIVED: 'neutral',
};

export function InboundMailPage(): React.JSX.Element {
  const session = useSession();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<InboundStatus | ''>('HELD');
  const list = useQuery(inboundQuery(status));
  const act = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) =>
      accept ? acceptInbound(id) : discardInbound(id),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['mail-inbound'] }),
  });
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader title={t('common:inboundMail.title')} />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
        {t('common:inboundMail.intro')}
      </p>
      <SelectField
        className="mb-4 max-w-xs"
        label={t('common:inboundMail.status')}
        value={status}
        onChange={(e) => {
          setStatus(e.target.value as InboundStatus | '');
        }}
        options={[
          ['', t('common:inboundMail.all')],
          ...INBOUND_STATUSES.map((s) => [s, t(`common:inboundMail.statuses.${s}`)] as const),
        ]}
      />
      <FormError error={act.error} />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('common:inboundMail.empty')}
      >
        <DataTable label={t('common:inboundMail.title')}>
          <thead>
            <tr>
              <th className={th}>{t('common:inboundMail.received')}</th>
              <th className={th}>{t('common:inboundMail.from')}</th>
              <th className={th}>{t('common:inboundMail.subject')}</th>
              <th className={th}>{t('common:inboundMail.status')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>{formatDateTime(row.receivedAt, session.user.timeZone)}</td>
                <td className={`${td} break-all`}>{row.fromAddress}</td>
                <td className={td}>
                  {row.subject ?? ''}
                  {row.error ? <p className="text-xs text-muted-foreground">{row.error}</p> : null}
                </td>
                <td className={td}>
                  <Badge tone={TONE[row.status]}>
                    {t(`common:inboundMail.statuses.${row.status}`)}
                  </Badge>{' '}
                  {row.ticketId && row.ticketNumber ? (
                    <Link
                      to="/agent/tickets"
                      search={{ view: 'all', id: row.ticketId }}
                      className="text-primary underline-offset-4 hover:underline"
                    >
                      {row.ticketNumber}
                    </Link>
                  ) : null}
                </td>
                <td className={td}>
                  {row.status === 'HELD' || row.status === 'FAILED' ? (
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        disabled={act.isPending}
                        onClick={() => {
                          act.mutate({ id: row.id, accept: true });
                        }}
                      >
                        {t('common:inboundMail.accept')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={act.isPending}
                        onClick={() => {
                          act.mutate({ id: row.id, accept: false });
                        }}
                      >
                        {t('common:inboundMail.discard')}
                      </Button>
                    </div>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}
