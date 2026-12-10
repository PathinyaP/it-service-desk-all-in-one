import {
  DELIVERY_STATUSES,
  NOTIFY_CHANNELS,
  NOTIFY_EVENTS,
  NOTIFY_RECIPIENTS,
  type NotificationRule,
  type NotificationRuleInput,
  type NotifyChannel,
  type NotifyEvent,
  type NotifyRecipient,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  DataTable,
  formatDateTime,
  PageHeader,
  SavedNote,
  SelectField,
  td,
  th,
  UserPicker,
  type PickedUser,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { t } from '@/lib/i18n';
import { teamsWebhooksQuery } from '@/lib/teams';
import {
  channelLabel,
  deliveriesQuery,
  deliveryStatusLabel,
  eventLabel,
  previewTemplate,
  recipientLabel,
  resetTemplate,
  rulesQuery,
  saveTemplate,
  templatesQuery,
  variablesOf,
  type DeliveryStatus,
  type TemplateKey,
} from '@/lib/notifications';
import { useSession } from '@/lib/session';
import { ListState, NewButton, RowActions, useCrud } from './org';

// Admin → Notifications (FR-NTF-2, FR-ADM-7): rules, templates with preview, delivery log.

// --- rules ---

export function NotificationRulesPage(): React.JSX.Element {
  const list = useQuery(rulesQuery);
  const crud = useCrud<NotificationRule>('notification-rules');
  const rows = list.data ?? [];
  return (
    <section>
      <PageHeader
        title={t('admin:notify.rules.title')}
        actions={<NewButton label={t('admin:notify.rules.new')} onClick={crud.startNew} />}
      />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">
        {t('admin:notify.rules.intro')}
      </p>
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:notify.rules.empty')}
      >
        <DataTable label={t('admin:notify.rules.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:notify.rules.event')}</th>
              <th className={th}>{t('admin:notify.rules.recipient')}</th>
              <th className={th}>{t('admin:notify.rules.channel')}</th>
              <th className={th}>{t('admin:notify.rules.name')}</th>
              <th className={th} />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>{eventLabel(row.event)}</td>
                <td className={td}>
                  {row.recipientType === 'USER' || row.recipientType === 'TEAMS_CHANNEL'
                    ? (row.recipientName ?? '?')
                    : recipientLabel(row.recipientType)}
                </td>
                <td className={td}>{channelLabel(row.channel)}</td>
                <td className={td}>
                  {row.name}{' '}
                  {row.isActive ? null : <Badge>{t('admin:notify.rules.inactive')}</Badge>}
                </td>
                <td className={td}>
                  <RowActions
                    name={row.name}
                    onEdit={() => {
                      crud.startEdit(row);
                    }}
                    onDelete={() => {
                      crud.startDelete(row);
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
      {crud.editing ? (
        <RuleDialog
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
        description={t('admin:notify.rules.deleteConfirm', { name: crud.deleting?.name ?? '' })}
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

function RuleDialog({
  row,
  pending,
  error,
  onClose,
  onSave,
}: {
  row: NotificationRule | null;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSave: (body: NotificationRuleInput) => void;
}) {
  const [name, setName] = useState(row?.name ?? '');
  const [event, setEvent] = useState<NotifyEvent>(row?.event ?? 'ticket.created');
  const teamsRow = row?.recipientType === 'TEAMS_CHANNEL';
  const [recipientType, setRecipient] = useState<NotifyRecipient>(
    !row || teamsRow ? 'REQUESTER' : row.recipientType,
  );
  const [user, setUser] = useState<PickedUser | null>(
    row?.recipientType === 'USER' && row.recipientRef
      ? { id: row.recipientRef, displayName: row.recipientName ?? '?' }
      : null,
  );
  const [webhookId, setWebhookId] = useState(teamsRow ? (row.recipientRef ?? '') : '');
  const [channel, setChannel] = useState<NotifyChannel>(row?.channel ?? 'IN_APP');
  // A Teams post goes to a webhook (Admin → Teams webhooks), never to a person.
  const isTeams = channel === 'TEAMS';
  const webhooks = useQuery({ ...teamsWebhooksQuery, enabled: isTeams });
  const [isActive, setActive] = useState(row?.isActive ?? true);
  return (
    <ConfirmDialog
      open
      onOpenChange={onClose}
      title={row ? t('admin:notify.rules.edit') : t('admin:notify.rules.new')}
      confirmLabel={t('common:action.save')}
      pending={pending}
      error={error}
      onConfirm={() => {
        onSave({
          name,
          event,
          recipientType: isTeams ? 'TEAMS_CHANNEL' : recipientType,
          recipientRef: isTeams
            ? webhookId || null
            : recipientType === 'USER'
              ? (user?.id ?? null)
              : null,
          channel,
          isActive,
          sortOrder: row?.sortOrder ?? 0,
        });
      }}
    >
      <Field
        label={t('admin:notify.rules.name')}
        required
        maxLength={200}
        autoFocus
        value={name}
        onChange={(e) => {
          setName(e.target.value);
        }}
      />
      <SelectField
        label={t('admin:notify.rules.event')}
        value={event}
        onChange={(e) => {
          setEvent(e.target.value as NotifyEvent);
        }}
        options={NOTIFY_EVENTS.filter((v) => v !== 'automation.notify').map(
          (v) => [v, eventLabel(v)] as const,
        )}
      />
      <SelectField
        label={t('admin:notify.rules.channel')}
        value={channel}
        onChange={(e) => {
          setChannel(e.target.value as NotifyChannel);
        }}
        options={NOTIFY_CHANNELS.map((v) => [v, channelLabel(v)] as const)}
      />
      {isTeams ? (
        <SelectField
          label={t('admin:notify.rules.webhook')}
          hint={t('admin:notify.rules.webhookHint')}
          value={webhookId}
          onChange={(e) => {
            setWebhookId(e.target.value);
          }}
          options={[
            ['', ''] as const,
            ...(webhooks.data ?? []).map((w) => [w.id, w.name] as const),
          ]}
        />
      ) : (
        <>
          <SelectField
            label={t('admin:notify.rules.recipient')}
            value={recipientType}
            onChange={(e) => {
              setRecipient(e.target.value as NotifyRecipient);
            }}
            options={NOTIFY_RECIPIENTS.filter((v) => v !== 'TEAMS_CHANNEL').map(
              (v) => [v, recipientLabel(v)] as const,
            )}
          />
          {recipientType === 'USER' ? (
            <UserPicker label={t('admin:notify.rules.user')} value={user} onChange={setUser} />
          ) : null}
        </>
      )}
      <CheckboxField
        label={t('admin:notify.rules.active')}
        checked={isActive}
        onChange={(e) => {
          setActive(e.target.checked);
        }}
      />
    </ConfirmDialog>
  );
}

// --- templates ---

export function NotificationTemplatesPage(): React.JSX.Element {
  const list = useQuery(templatesQuery);
  const [key, setKey] = useState<TemplateKey>({
    event: 'ticket.created',
    channel: 'EMAIL',
    locale: 'en',
  });
  const locales = [...new Set((list.data ?? []).map((row) => row.locale))];
  const current = list.data?.find(
    (row) => row.event === key.event && row.channel === key.channel && row.locale === key.locale,
  );
  return (
    <section className="max-w-4xl">
      <PageHeader title={t('admin:notify.templates.title')} />
      <p className="mb-4 text-sm text-muted-foreground">{t('admin:notify.templates.intro')}</p>
      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <SelectField
          label={t('admin:notify.rules.event')}
          value={key.event}
          onChange={(e) => {
            setKey({ ...key, event: e.target.value as NotifyEvent });
          }}
          options={NOTIFY_EVENTS.map((v) => [v, eventLabel(v)] as const)}
        />
        <SelectField
          label={t('admin:notify.rules.channel')}
          value={key.channel}
          onChange={(e) => {
            setKey({ ...key, channel: e.target.value as NotifyChannel });
          }}
          options={NOTIFY_CHANNELS.map((v) => [v, channelLabel(v)] as const)}
        />
        <SelectField
          label={t('admin:notify.templates.language')}
          value={key.locale}
          onChange={(e) => {
            setKey({ ...key, locale: e.target.value });
          }}
          options={locales.map((v) => [v, v] as const)}
        />
      </div>
      <ListState error={list.error} pending={list.isPending} empty={!current} emptyText="">
        {current ? (
          <TemplateEditor
            key={`${key.event}|${key.channel}|${key.locale}|${current.updatedAt ?? ''}`}
            templateKey={key}
            subject={current.subject}
            body={current.body}
            isCustom={current.isCustom}
          />
        ) : null}
      </ListState>
    </section>
  );
}

function TemplateEditor({
  templateKey,
  subject: savedSubject,
  body: savedBody,
  isCustom,
}: {
  templateKey: TemplateKey;
  subject: string;
  body: string;
  isCustom: boolean;
}) {
  const queryClient = useQueryClient();
  const [subject, setSubject] = useState(savedSubject);
  const [body, setBody] = useState(savedBody);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notification-templates'] });
  const save = useMutation({
    mutationFn: () => saveTemplate(templateKey, { subject, body }),
    onSuccess: refresh,
  });
  const reset = useMutation({ mutationFn: () => resetTemplate(templateKey), onSuccess: refresh });
  const preview = useMutation({
    mutationFn: () => previewTemplate(templateKey, { subject, body }),
  });
  const isEmail = templateKey.channel === 'EMAIL';

  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <p className="text-sm">
        {isCustom ? (
          <Badge tone="good">{t('admin:notify.templates.custom')}</Badge>
        ) : (
          <Badge>{t('admin:notify.templates.builtIn')}</Badge>
        )}
      </p>
      <Field
        label={
          isEmail ? t('admin:notify.templates.subject') : t('admin:notify.templates.inAppTitle')
        }
        required
        maxLength={400}
        value={subject}
        onChange={(e) => {
          setSubject(e.target.value);
        }}
      />
      <div className="grid gap-2">
        <Label htmlFor="template-body">
          {isEmail ? t('admin:notify.templates.bodyHtml') : t('admin:notify.templates.bodyText')}
        </Label>
        <textarea
          id="template-body"
          rows={isEmail ? 10 : 3}
          required
          className="rounded-md border bg-background px-3 py-2 font-mono text-sm"
          aria-describedby="template-body-hint"
          value={body}
          onChange={(e) => {
            setBody(e.target.value);
          }}
        />
        <p id="template-body-hint" className="text-sm text-muted-foreground">
          {t('admin:notify.templates.variables', { list: variablesOf(templateKey.event) })}
        </p>
      </div>
      <FormError error={save.error ?? reset.error ?? preview.error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" disabled={save.isPending}>
          {t('common:action.save')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={preview.isPending}
          onClick={() => {
            preview.mutate();
          }}
        >
          {t('admin:notify.templates.preview')}
        </Button>
        {isCustom ? (
          <Button
            type="button"
            variant="outline"
            disabled={reset.isPending}
            onClick={() => {
              reset.mutate();
            }}
          >
            {t('admin:notify.templates.reset')}
          </Button>
        ) : null}
        <SavedNote show={save.isSuccess} text={t('admin:notify.templates.saved')} />
      </div>
      {preview.data ? (
        <div className="grid gap-2 rounded-md border p-3" aria-live="polite">
          <p className="text-sm font-medium">{preview.data.subject}</p>
          {isEmail ? (
            // Sandboxed: the server-rendered message shows as the recipient would see it, no scripts.
            <iframe
              title={t('admin:notify.templates.preview')}
              sandbox=""
              srcDoc={preview.data.body}
              className="h-96 w-full rounded border bg-white"
            />
          ) : (
            <p className="text-sm whitespace-pre-wrap text-muted-foreground">{preview.data.body}</p>
          )}
        </div>
      ) : null}
    </form>
  );
}

// --- delivery log ---

export function DeliveryLogPage(): React.JSX.Element {
  const session = useSession();
  const [status, setStatus] = useState<DeliveryStatus | ''>('');
  const list = useQuery(deliveriesQuery(status));
  const rows = list.data ?? [];
  const tone = (s: DeliveryStatus) =>
    s === 'SENT' ? 'good' : s === 'FAILED' ? 'bad' : s === 'SKIPPED' ? 'warn' : 'neutral';
  return (
    <section>
      <PageHeader title={t('admin:notify.log.title')} />
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">{t('admin:notify.log.intro')}</p>
      <SelectField
        className="mb-4 max-w-xs"
        label={t('admin:notify.log.status')}
        value={status}
        onChange={(e) => {
          setStatus(e.target.value as DeliveryStatus | '');
        }}
        options={[
          ['', t('admin:notify.log.all')],
          ...DELIVERY_STATUSES.map((s) => [s, deliveryStatusLabel(s)] as const),
        ]}
      />
      <ListState
        error={list.error}
        pending={list.isPending}
        empty={rows.length === 0}
        emptyText={t('admin:notify.log.empty')}
      >
        <DataTable label={t('admin:notify.log.title')}>
          <thead>
            <tr>
              <th className={th}>{t('admin:notify.log.when')}</th>
              <th className={th}>{t('admin:notify.rules.event')}</th>
              <th className={th}>{t('admin:notify.rules.channel')}</th>
              <th className={th}>{t('admin:notify.log.recipient')}</th>
              <th className={th}>{t('admin:notify.log.status')}</th>
              <th className={th}>{t('admin:notify.log.error')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td className={td}>{formatDateTime(row.createdAt, session.user.timeZone)}</td>
                <td className={td}>{row.event ? eventLabel(row.event) : ''}</td>
                <td className={td}>{channelLabel(row.channel)}</td>
                <td className={`${td} break-all`}>{row.recipient}</td>
                <td className={td}>
                  <Badge tone={tone(row.status)}>{deliveryStatusLabel(row.status)}</Badge>
                </td>
                <td className={`${td} text-muted-foreground`}>{row.error ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </DataTable>
      </ListState>
    </section>
  );
}
