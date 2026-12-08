import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { Badge } from '@/components/admin';
import { FormError } from '@/components/form-error';
import { leaverCheckQuery, ticketAccessQuery } from '@/lib/access';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

/**
 * Offboarding ticket (FR-AUD-4): what the person leaving still has. Shown only for tickets with
 * a person-leaving answer; with the BLOCK setting the ticket cannot be resolved until it is empty.
 */
export function TicketLeaverCheck({ ticketId }: { ticketId: string }) {
  const permissions = useSession().permissions;
  const allowed = permissions.includes('audit.access.read');
  const canOpenAssets = permissions.includes('asset.read.all');
  const check = useQuery({ ...leaverCheckQuery(ticketId), enabled: allowed });
  if (!allowed || (!check.data?.leaver && !check.error)) return null;
  const data = check.data;
  const clear = data ? data.grants.length === 0 && data.assets.length === 0 : false;
  return (
    <section className="grid gap-2 rounded-md border p-3 text-sm">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('common:access.leaver.title')}
      </h3>
      <FormError error={check.error} />
      {data?.leaver && (
        <>
          <p className="font-medium">{data.leaver.displayName}</p>
          {clear ? (
            <p className="text-green-700 dark:text-green-400">{t('common:access.leaver.clear')}</p>
          ) : (
            <>
              <p className={data.mode === 'BLOCK' ? 'text-destructive' : 'text-muted-foreground'}>
                {data.mode === 'BLOCK'
                  ? t('common:access.leaver.blocked')
                  : t('common:access.leaver.warn')}
              </p>
              <ul className="grid gap-1" aria-label={t('common:access.grants')}>
                {data.grants.map((g) => (
                  <li key={g.id}>
                    <Link
                      to="/agent/system-accounts/$accountId"
                      params={{ accountId: g.accountId }}
                      className="hover:underline"
                    >
                      {g.systemName}: {g.roleName}{' '}
                      <span className="text-muted-foreground">({g.accountName})</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <ul className="grid gap-1" aria-label={t('common:asset.title')}>
                {data.assets.map((a) => (
                  <li key={a.id}>
                    {canOpenAssets ? (
                      <Link
                        to="/agent/assets/$assetId"
                        params={{ assetId: a.id }}
                        className="hover:underline"
                      >
                        <span className="font-mono text-xs">{a.assetTag}</span> {a.name}
                      </Link>
                    ) : (
                      <span>
                        <span className="font-mono text-xs">{a.assetTag}</span> {a.name}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  );
}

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
