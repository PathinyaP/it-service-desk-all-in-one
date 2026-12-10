import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { assetsQuery, linkAsset, ticketAssetsQuery, unlinkAsset } from '@/lib/assets';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

/** Ticket side panel: linked assets (FR-AST-3); `asset.write` adds and removes links. */
export function TicketAssets({ ticketId }: { ticketId: string }) {
  const permissions = useSession().permissions;
  const canWrite = permissions.includes('asset.write');
  const canOpen = permissions.includes('asset.read.all');
  const queryClient = useQueryClient();
  const searchId = useId();
  const [term, setTerm] = useState('');
  const search = term.trim();
  const linked = useQuery(ticketAssetsQuery(ticketId));
  const found = useQuery({ ...assetsQuery({ search }), enabled: canWrite && search.length >= 2 });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['ticket-assets', ticketId] });
    void queryClient.invalidateQueries({ queryKey: ['assets'] });
  };
  const add = useMutation({
    mutationFn: (assetId: string) => linkAsset(ticketId, assetId),
    onSuccess: () => {
      setTerm('');
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (assetId: string) => unlinkAsset(ticketId, assetId),
    onSuccess: refresh,
  });
  const rows = linked.data ?? [];
  if (!canWrite && rows.length === 0) return null;
  const options = (found.data ?? []).filter((a) => !rows.some((r) => r.id === a.id)).slice(0, 8);

  return (
    <section className="grid gap-2 rounded-md border p-3 text-sm">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {t('common:asset.title')}
      </h3>
      {rows.length === 0 && <p className="text-muted-foreground">{t('common:asset.noneLinked')}</p>}
      <ul className="grid gap-1">
        {rows.map((asset) => (
          <li key={asset.id} className="flex items-center justify-between gap-2">
            {canOpen ? (
              <Link
                to="/agent/assets/$assetId"
                params={{ assetId: asset.id }}
                className="truncate hover:underline"
              >
                <span className="font-mono text-xs">{asset.assetTag}</span> {asset.name}
              </Link>
            ) : (
              <span className="truncate">
                <span className="font-mono text-xs">{asset.assetTag}</span> {asset.name}
              </span>
            )}
            {canWrite && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t('common:asset.unlink', { tag: asset.assetTag })}
                onClick={() => {
                  remove.mutate(asset.id);
                }}
              >
                <X aria-hidden="true" />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canWrite && (
        <>
          <label htmlFor={searchId} className="sr-only">
            {t('common:asset.linkSearch')}
          </label>
          <Input
            id={searchId}
            type="search"
            autoComplete="off"
            placeholder={t('common:asset.linkSearch')}
            value={term}
            onChange={(e) => {
              setTerm(e.target.value);
            }}
          />
          {search.length >= 2 && found.data && (
            <ul
              className="grid max-h-48 overflow-y-auto rounded-md border"
              aria-label={t('common:asset.linkSearch')}
            >
              {options.length === 0 ? (
                <li className="px-3 py-2 text-muted-foreground">{t('common:asset.none')}</li>
              ) : (
                options.map((asset) => (
                  <li key={asset.id}>
                    <button
                      type="button"
                      className="w-full px-3 py-1.5 text-left hover:bg-accent focus-visible:bg-accent focus-visible:-outline-offset-2"
                      onClick={() => {
                        add.mutate(asset.id);
                      }}
                    >
                      <span className="font-mono text-xs">{asset.assetTag}</span> {asset.name}
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </>
      )}
      <FormError error={linked.error ?? add.error ?? remove.error} />
    </section>
  );
}
