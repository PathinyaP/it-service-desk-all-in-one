import {
  MAIL_CHANNEL_KINDS,
  UNKNOWN_SENDER_RULES,
  type MailChannel,
  type MailTestResult,
  type UnknownSenderRule,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  PageHeader,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { MailChannelFields } from '@/components/mail-channel-form';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import {
  channelForm,
  channelInput,
  mailChannelsQuery,
  testChannel,
  type ChannelForm,
} from '@/lib/mail';
import { settingsQuery } from '@/lib/servicedesk';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Email channels (docs/08-channels.md): SMTP / IMAP / Microsoft Graph, test, unknown senders.

export function MailChannelsPage(): React.JSX.Element {
  const list = useQuery(mailChannelsQuery);
  const crud = useCrud<MailChannel>('mail-channels');
  const [testing, setTesting] = useState<MailChannel | null>(null);
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:mail.title')}
        actions={<NewButton label={t('admin:mail.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:mail.intro')}</p>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:mail.empty')}
      >
        <DataTable label={t('admin:mail.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:mail.name')}</th>
              <th className={th}>{t('admin:mail.kind')}</th>
              <th className={th}>{t('admin:mail.direction')}</th>
              <th className={th}>{t('admin:mail.address')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>
                  {row.name} {row.isEnabled ? null : <Badge>{t('admin:mail.disabled')}</Badge>}
                </td>
                <td className={td}>{t(`admin:mail.kinds.${row.kind}`)}</td>
                <td className={td}>{t(`admin:mail.directions.${row.direction}`)}</td>
                <td className={`${td} break-all`}>
                  {[row.config.mailbox, row.config.address, row.config.fromAddress].find(
                    (a): a is string => typeof a === 'string',
                  ) ?? ''}
                </td>
                <td className={td}>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTesting(row);
                      }}
                    >
                      {t('admin:mail.test')}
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
      <UnknownSenderSetting />
      {crud.editing ? (
        <ChannelDialog
          row={crud.editing === 'new' ? null : crud.editing}
          pending={crud.save.isPending}
          error={crud.save.error}
          onClose={crud.close}
          onSave={(form) => {
            crud.save.mutate(channelInput(form));
          }}
        />
      ) : null}
      {testing ? (
        <TestDialog
          row={testing}
          onClose={() => {
            setTesting(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={crud.deleting !== null}
        onOpenChange={crud.closeDelete}
        title={t('common:action.delete')}
        description={t('admin:mail.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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

function ChannelDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: MailChannel | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (form: ChannelForm) => void;
}) {
  const [form, setForm] = useState(() => channelForm(row));
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:mail.edit') : t('admin:mail.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave(form);
      }}
    >
      <MailChannelFields
        form={form}
        onChange={(patch) => {
          setForm((f) => ({ ...f, ...patch }));
        }}
        kinds={MAIL_CHANNEL_KINDS}
        kindLocked={row !== null}
        secretSet={row?.secretSet ?? false}
        routing
      />
    </ConfirmDialog>
  );
}

function TestDialog({ row, onClose }: { row: MailChannel; onClose: () => void }) {
  const [to, setTo] = useState('');
  const [result, setResult] = useState<MailTestResult | null>(null);
  const test = useMutation({
    mutationFn: () => testChannel(row.id, row.direction === 'IN' ? '' : to),
    onSuccess: setResult,
  });
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={t('admin:mail.testTitle', { name: row.name })}
      confirmLabel={t('admin:mail.test')}
      pending={test.isPending}
      error={test.error}
      onConfirm={() => {
        setResult(null);
        test.mutate();
      }}
    >
      {row.direction === 'IN' ? null : (
        <Field
          label={t('admin:mail.testTo')}
          hint={t('admin:mail.testToHint')}
          type="email"
          value={to}
          onChange={(e) => {
            setTo(e.target.value);
          }}
        />
      )}
      {result ? (
        <p
          role="status"
          className={result.ok ? 'text-sm text-primary' : 'text-sm text-destructive'}
        >
          {result.ok
            ? t('admin:mail.testOk')
            : t('admin:mail.testFailed', { error: result.error ?? '' })}
        </p>
      ) : null}
    </ConfirmDialog>
  );
}

function UnknownSenderSetting() {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const stored = settings.data?.find((s) => s.key === 'mail.unknownSender')?.value as
    UnknownSenderRule | undefined;
  const save = useMutation({
    mutationFn: (value: UnknownSenderRule) =>
      apiSend('PUT', '/api/v1/settings/mail.unknownSender', { value }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['settings'] }),
  });
  if (!stored) return null;
  return (
    <div className="mt-6 grid max-w-md gap-2">
      <FormError error={save.error} />
      <SelectField
        label={t('admin:mail.unknownSender')}
        hint={t('admin:mail.unknownSenderHint')}
        value={stored}
        disabled={save.isPending}
        options={UNKNOWN_SENDER_RULES.map((r) => [r, t(`admin:mail.unknownRules.${r}`)] as const)}
        onChange={(e) => {
          save.mutate(e.target.value as UnknownSenderRule);
        }}
      />
    </div>
  );
}
