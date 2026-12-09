import { teamsTestResultSchema, type TeamsTestResult, type TeamsWebhook } from '@itdesk/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  PageHeader,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { teamsWebhooksQuery } from '@/lib/teams';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Teams webhooks (docs/08-channels.md): Workflows URLs that notification rules post to.

export function TeamsWebhooksPage(): React.JSX.Element {
  const list = useQuery(teamsWebhooksQuery);
  const crud = useCrud<TeamsWebhook>('teams-webhooks');
  const [result, setResult] = useState<{ name: string; result: TeamsTestResult } | null>(null);
  const test = useMutation({
    mutationFn: (row: TeamsWebhook) =>
      apiSend('POST', `/api/v1/teams-webhooks/${row.id}/test`, {}, teamsTestResultSchema),
    onSuccess: (data, row) => {
      setResult({ name: row.name, result: data });
    },
  });
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:teamsWebhooks.title')}
        actions={<NewButton label={t('admin:teamsWebhooks.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
        {t('admin:teamsWebhooks.intro')}
      </p>
      {result ? (
        <p
          role="status"
          className={`mb-4 text-sm ${result.result.ok ? 'text-primary' : 'text-destructive'}`}
        >
          {result.result.ok
            ? t('admin:teamsWebhooks.testOk', { name: result.name })
            : t('admin:teamsWebhooks.testFailed', {
                name: result.name,
                error: result.result.error ?? '',
              })}
        </p>
      ) : null}
      <ListState
        error={list.error ?? test.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:teamsWebhooks.empty')}
      >
        <DataTable label={t('admin:teamsWebhooks.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:teamsWebhooks.name')}</th>
              <th className={th}>{t('admin:teamsWebhooks.host')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  {row.name}{' '}
                  {row.isEnabled ? null : <Badge>{t('admin:teamsWebhooks.disabled')}</Badge>}
                </td>
                <td className={`${td} break-all`}>{row.host ?? ''}</td>
                <td className={td}>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={test.isPending}
                      onClick={() => {
                        setResult(null);
                        test.mutate(row);
                      }}
                    >
                      {t('admin:teamsWebhooks.test')}
                    </Button>
                    <RowActions
                      name={row.name}
                      onEdit={() => {
                        crud.startEdit(row);
                      }}
                      onDelete={() => {
                        crud.startDelete(row);
                      }}
                    />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <WebhookDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(body) => {
            crud.save.mutate(body);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:teamsWebhooks.deleteConfirm', { name: crud.deleting?.name ?? '' })}
        confirmLabel={t('common:action.delete')}
        destructive
        pending={crud.remove.isPending}
        error={crud.remove.error}
        onConfirm={() => {
          if (crud.deleting) crud.remove.mutate(crud.deleting.id);
        }}
      />
    </section>
  );
}

function WebhookDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: TeamsWebhook | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: { name: string; url: string; isEnabled: boolean }) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [url, setUrl] = useState('');
  const [isEnabled, setEnabled] = useState(row?.isEnabled ?? true);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:teamsWebhooks.edit') : t('admin:teamsWebhooks.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({ name, url: url.trim(), isEnabled });
      }}
    >
      <Field
        label={t('admin:teamsWebhooks.name')}
        value={name}
        required
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <Field
        label={t('admin:teamsWebhooks.url')}
        hint={row ? t('admin:teamsWebhooks.urlKept') : t('admin:teamsWebhooks.urlHint')}
        type="password"
        autoComplete="off"
        value={url}
        required={row === null}
        onChange={(e) => {
          setUrl(e.target.value);
        }}
      />
      <CheckboxField
        label={t('admin:teamsWebhooks.enabled')}
        checked={isEnabled}
        onChange={(e) => {
          setEnabled(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}
