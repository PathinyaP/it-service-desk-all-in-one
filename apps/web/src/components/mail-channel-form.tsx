import { MAIL_DIRECTIONS, SMTP_SECURITY, type MailChannelKind } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import { CheckboxField, SelectField } from '@/components/admin';
import { Field } from '@/components/field';
import { teamsQuery } from '@/lib/admin';
import { t } from '@/lib/i18n';
import type { ChannelForm } from '@/lib/mail';
import { categoriesQuery, categoryOptions } from '@/lib/servicedesk';

/**
 * Fields of one email channel (Admin → Email channels, setup wizard). `kinds` limits the choice
 * (the wizard offers outgoing kinds only); the kind is fixed once a channel is saved.
 */
export function MailChannelFields({
  form,
  onChange,
  kinds,
  kindLocked,
  secretSet,
  routing,
}: {
  form: ChannelForm;
  onChange: (patch: Partial<ChannelForm>) => void;
  kinds: readonly MailChannelKind[];
  kindLocked: boolean;
  secretSet: boolean;
  /** Show the team/category of new tickets (incoming mailboxes). */
  routing: boolean;
}) {
  const set = (key: keyof ChannelForm) => (e: { target: { value: string } }) => {
    onChange({ [key]: e.target.value });
  };
  const incoming = form.kind === 'IMAP' || (form.kind === 'GRAPH_MAIL' && form.direction !== 'OUT');
  const secretHint = secretSet ? t('admin:mail.secretKept') : undefined;
  return (
    <>
      <SelectField
        label={t('admin:mail.kind')}
        value={form.kind}
        disabled={kindLocked}
        options={kinds.map((k) => [k, t(`admin:mail.kinds.${k}`)] as const)}
        onChange={(e) => {
          const kind = e.target.value as MailChannelKind;
          onChange({ kind, port: kind === 'SMTP' ? '587' : kind === 'IMAP' ? '993' : '' });
        }}
      />
      <Field
        label={t('admin:mail.name')}
        required
        maxLength={100}
        value={form.name}
        onChange={set('name')}
      />
      {form.kind === 'GRAPH_MAIL' ? (
        <>
          {kinds.includes('IMAP') ? (
            <SelectField
              label={t('admin:mail.direction')}
              value={form.direction}
              options={MAIL_DIRECTIONS.map((d) => [d, t(`admin:mail.directions.${d}`)] as const)}
              onChange={set('direction')}
            />
          ) : null}
          <Field
            label={t('admin:mail.tenantId')}
            required
            value={form.tenantId}
            onChange={set('tenantId')}
          />
          <Field
            label={t('admin:mail.clientId')}
            required
            value={form.clientId}
            onChange={set('clientId')}
          />
          <Field
            label={t('admin:mail.clientSecret')}
            type="password"
            autoComplete="off"
            required={!secretSet}
            hint={secretHint}
            value={form.secret}
            onChange={set('secret')}
          />
          <Field
            label={t('admin:mail.mailbox')}
            hint={t('admin:mail.mailboxHint')}
            type="email"
            required
            value={form.mailbox}
            onChange={set('mailbox')}
          />
        </>
      ) : (
        <>
          <Field label={t('admin:mail.host')} required value={form.host} onChange={set('host')} />
          <Field
            label={t('admin:mail.port')}
            type="number"
            min={1}
            max={65535}
            required
            value={form.port}
            onChange={set('port')}
          />
          {form.kind === 'SMTP' ? (
            <SelectField
              label={t('admin:mail.security')}
              value={form.security}
              options={SMTP_SECURITY.map((s) => [s, t(`admin:mail.securityOptions.${s}`)] as const)}
              onChange={set('security')}
            />
          ) : (
            <CheckboxField
              label={t('admin:mail.tls')}
              checked={form.tls}
              onChange={(e) => {
                onChange({ tls: e.target.checked });
              }}
            />
          )}
          <Field
            label={t('admin:mail.username')}
            autoComplete="off"
            required={form.kind === 'IMAP'}
            value={form.username}
            onChange={set('username')}
          />
          <Field
            label={t('admin:mail.password')}
            type="password"
            autoComplete="off"
            hint={secretHint}
            value={form.secret}
            onChange={set('secret')}
          />
          {form.kind === 'SMTP' ? (
            <Field
              label={t('admin:mail.fromAddress')}
              type="email"
              required
              value={form.fromAddress}
              onChange={set('fromAddress')}
            />
          ) : (
            <>
              <Field
                label={t('admin:mail.address')}
                hint={t('admin:mail.addressHint')}
                type="email"
                required
                value={form.address}
                onChange={set('address')}
              />
              <Field
                label={t('admin:mail.folder')}
                required
                value={form.folder}
                onChange={set('folder')}
              />
              <Field
                label={t('admin:mail.processedFolder')}
                hint={t('admin:mail.processedFolderHint')}
                required
                value={form.processedFolder}
                onChange={set('processedFolder')}
              />
            </>
          )}
        </>
      )}
      {form.kind !== 'IMAP' && form.direction !== 'IN' ? (
        <Field
          label={t('admin:mail.fromName')}
          hint={t('admin:mail.fromNameHint')}
          maxLength={200}
          value={form.fromName}
          onChange={set('fromName')}
        />
      ) : null}
      {routing && incoming ? <RoutingFields form={form} onChange={onChange} /> : null}
      <CheckboxField
        label={t('admin:mail.enabled')}
        checked={form.isEnabled}
        onChange={(e) => {
          onChange({ isEnabled: e.target.checked });
        }}
      />
    </>
  );
}

function RoutingFields({
  form,
  onChange,
}: {
  form: ChannelForm;
  onChange: (patch: Partial<ChannelForm>) => void;
}) {
  const teams = useQuery(teamsQuery).data ?? [];
  const categories = useQuery(categoriesQuery).data ?? [];
  return (
    <>
      <SelectField
        label={t('admin:mail.team')}
        hint={t('admin:mail.routingHint')}
        value={form.teamId}
        options={[
          ['', t('admin:mail.none')],
          ...teams
            .filter((x) => x.isActive || x.id === form.teamId)
            .map((x) => [x.id, x.name] as const),
        ]}
        onChange={(e) => {
          onChange({ teamId: e.target.value });
        }}
      />
      <SelectField
        label={t('admin:mail.category')}
        value={form.categoryId}
        options={[
          ['', t('admin:mail.none')],
          ...categoryOptions(categories, form.categoryId || null),
        ]}
        onChange={(e) => {
          onChange({ categoryId: e.target.value });
        }}
      />
    </>
  );
}
