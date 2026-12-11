import type { TicketDetail } from '@itdesk/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { CheckboxField, SelectField } from '@/components/admin';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';

/**
 * Identity check (FR-TKT-12): the ticket's category asks agents to confirm who is asking. The
 * server refuses to resolve the ticket until it is done.
 */
export function IdentityCheck({ ticket }: { ticket: TicketDetail }) {
  const queryClient = useQueryClient();
  const [confirmed, setConfirmed] = useState(false);
  const [method, setMethod] = useState('');
  const save = useMutation({
    mutationFn: () => apiSend('PUT', `/api/v1/tickets/${ticket.id}/identity`, { method }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['tickets'] }),
  });
  if (!ticket.identityCheck) return null;
  const { methods, verified } = ticket.identityCheck;
  if (verified) {
    return (
      <p role="status" className="rounded-md border p-3 text-sm text-green-700 dark:text-green-400">
        {t('common:workspace.identity.done', {
          name: verified.by?.displayName ?? t('common:conversation.system'),
          method: verified.method,
          when: new Date(verified.at).toLocaleString(),
        })}
      </p>
    );
  }
  if (!['NEW', 'OPEN', 'PENDING'].includes(ticket.status.category)) return null;
  return (
    <form
      aria-label={t('common:workspace.identity.title')}
      className="grid gap-3 rounded-md border border-destructive p-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <div>
        <p className="font-semibold text-destructive">{t('common:workspace.identity.title')}</p>
        <p>{t('common:workspace.identity.intro')}</p>
      </div>
      <FormError error={save.error} />
      <div className="flex flex-wrap items-end gap-3">
        <SelectField
          label={t('common:workspace.identity.method')}
          required
          value={method}
          options={[['', '—'], ...methods.map((m) => [m, m] as const)]}
          onChange={(event) => {
            setMethod(event.target.value);
          }}
        />
        <CheckboxField
          label={t('common:workspace.identity.verified')}
          required
          checked={confirmed}
          onChange={(event) => {
            setConfirmed(event.target.checked);
          }}
        />
        <Button type="submit" size="sm" disabled={!confirmed || !method || save.isPending}>
          {t('common:action.save')}
        </Button>
      </div>
    </form>
  );
}
