import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/admin';
import { FormError } from '@/components/form-error';
import { ticketAccessQuery } from '@/lib/access';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

/**
 * Ticket side panel: access given or removed under this ticket (docs/11 §3.1 evidence).
 * Recorded on the account page with this ticket's number; needs `audit.access.read`.
 */
export function TicketAccess({ ticketId }: { ticketId: string }) {
  const allowed = useSession().permissions.includes('audit.access.read');
  const list = useQuery({ ...ticketAccessQuery(ticketId), enabled: allowed });
  const rows = list.data ?? [];
  if (!allowed || (rows.length === 0 && !list.error)) return null;
  return (
    <section className="grid gap-2 rounded-md border p-3 text-sm">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('common:access.grants')}
      </h3>
      <ul className="grid gap-1">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-2">
            <Link
              to="/agent/system-accounts/$accountId"
              params={{ accountId: row.accountId }}
              className="truncate hover:underline"
            >
              {row.systemName}: {row.roleName}{' '}
              <span className="text-muted-foreground">({row.accountName})</span>
            </Link>
            {row.revokeTicket?.id === ticketId ? (
              <Badge tone="bad">{t('common:access.field.revoked')}</Badge>
            ) : (
              <Badge tone="good">{t('common:access.field.granted')}</Badge>
            )}
          </li>
        ))}
      </ul>
      <FormError error={list.error} />
    </section>
  );
}
