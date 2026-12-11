import {
  matchingProfile,
  MFA_SCOPES,
  SECURITY_PROFILE_VALUES,
  SECURITY_PROFILES,
  type SecurityProfile,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import {
  Badge,
  CheckboxField,
  ConfirmDialog,
  PageHeader,
  SavedNote,
  SelectField,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { settingsQuery } from '@/lib/servicedesk';

// Admin → Security (docs/06-security.md §1): profile switch, then the single rules behind it.

const PROFILE_LABEL: Record<SecurityProfile, () => string> = {
  STANDARD: () => t('admin:security.profile.standard'),
  STRICT: () => t('admin:security.profile.strict'),
};
const SCOPE_LABEL: Record<(typeof MFA_SCOPES)[number], () => string> = {
  ROLES: () => t('admin:security.mfaScope.roles'),
  STAFF: () => t('admin:security.mfaScope.staff'),
  ALL: () => t('admin:security.mfaScope.all'),
};
/** Whole-number rules: key, label, smallest and largest value the server accepts. */
const NUMBERS = [
  ['security.password.minLength', () => t('admin:security.minLength'), 8, 128],
  ['security.lockout.maxFailures', () => t('admin:security.maxFailures'), 3, 100],
  ['security.lockout.minutes', () => t('admin:security.lockoutMinutes'), 1, 1440],
  ['security.session.agentIdleMinutes', () => t('admin:security.agentIdle'), 5, 43_200],
  ['security.session.portalIdleMinutes', () => t('admin:security.portalIdle'), 5, 129_600],
  ['security.session.adminReauthMinutes', () => t('admin:security.adminReauth'), 0, 1440],
] as const;

const IPS = 'security.admin.allowedIps';
const METHODS = 'security.identityCheck.methods';
/** Comma-separated text to a list: trimmed, no blanks or repeats. */
const toList = (text: string) => [
  ...new Set(
    text
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
  ),
];

export function SecurityPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const settings = useQuery(settingsQuery);
  const stored = (key: string) => settings.data?.find((s) => s.key === key)?.value;
  const [edits, setEdits] = useState<Record<string, unknown>>({});
  /** The allow-list as typed; undefined = unchanged. */
  const [allowedIps, setAllowedIps] = useState<string>();
  /** The verification methods as typed; undefined = unchanged. */
  const [methods, setMethods] = useState<string>();
  const [applying, setApplying] = useState<SecurityProfile | null>(null);
  const mfaScope = useRef<HTMLSelectElement>(null);
  const shown = (key: string) => (key in edits ? edits[key] : stored(key));
  const edit = (key: string, value: unknown) => {
    setEdits((current) => ({ ...current, [key]: value }));
  };
  const refresh = async () => {
    setEdits({});
    setAllowedIps(undefined);
    setMethods(undefined);
    await queryClient.invalidateQueries({ queryKey: ['settings'] });
  };
  const save = useMutation({
    mutationFn: async () => {
      for (const [key, value] of Object.entries(edits)) {
        await apiSend('PUT', `/api/v1/settings/${key}`, { value });
      }
      if (allowedIps !== undefined) {
        await apiSend('PUT', `/api/v1/settings/${IPS}`, { value: toList(allowedIps) });
      }
      if (methods !== undefined) {
        await apiSend('PUT', `/api/v1/settings/${METHODS}`, { value: toList(methods) });
      }
    },
    onSuccess: refresh,
  });
  const apply = useMutation({
    mutationFn: (profile: SecurityProfile) =>
      apiSend('PUT', '/api/v1/security-profile', { profile }),
    onSuccess: async () => {
      setApplying(null);
      await refresh();
    },
  });

  if (settings.isPending) return <p role="status">{t('common:status.loading')}</p>;
  if (settings.error) return <FormError error={settings.error} />;
  const current = matchingProfile(stored);
  const ranges = allowedIps ?? ((stored(IPS) as string[] | undefined) ?? []).join(', ');
  const noScanner = shown('uploads.requireScan') === true && shown('uploads.clamavAddress') === '';

  return (
    <section>
      <PageHeader title={t('admin:security.title')} />
      <div className="mb-6 grid max-w-2xl gap-3 rounded-md border p-4">
        <h2 className="font-semibold">
          {t('admin:security.profile.title')}{' '}
          <Badge tone={current === 'STRICT' ? 'good' : 'neutral'}>
            {current ? PROFILE_LABEL[current]() : t('admin:security.profile.custom')}
          </Badge>
        </h2>
        <p className="text-sm text-muted-foreground">{t('admin:security.profile.intro')}</p>
        <div className="text-sm text-muted-foreground">
          <p>{t('admin:security.profile.strictMfa')}</p>
          <Button
            type="button"
            variant="link"
            className="px-0"
            onClick={() => mfaScope.current?.focus()}
          >
            {t('admin:security.profile.strictMfaLink')}
          </Button>
        </div>
        <div className="flex gap-2">
          {SECURITY_PROFILES.map((profile) => (
            <Button
              key={profile}
              variant="outline"
              disabled={profile === current}
              onClick={() => {
                apply.reset();
                setApplying(profile);
              }}
            >
              {t('admin:security.profile.apply', { profile: PROFILE_LABEL[profile]() })}
            </Button>
          ))}
        </div>
      </div>

      <form
        className="grid max-w-2xl gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <FormError error={save.error} />
        {NUMBERS.map(([key, label, min, max]) => (
          <Field
            key={key}
            label={label()}
            type="number"
            required
            min={min}
            max={max}
            value={Number.isNaN(shown(key)) ? '' : String(shown(key))}
            onChange={(e) => {
              edit(key, e.target.valueAsNumber);
            }}
          />
        ))}
        <SelectField
          ref={mfaScope}
          label={t('admin:security.mfaScope.label')}
          hint={t('admin:security.mfaScope.hint')}
          value={shown('security.mfa.scope') as string}
          options={MFA_SCOPES.map((scope) => [scope, SCOPE_LABEL[scope]()] as const)}
          onChange={(e) => {
            edit('security.mfa.scope', e.target.value);
          }}
        />
        <Field
          label={t('admin:security.allowedIps')}
          hint={t('admin:security.allowedIpsHint')}
          value={ranges}
          onChange={(e) => {
            setAllowedIps(e.target.value);
          }}
        />
        <Field
          label={t('admin:security.clamav')}
          hint={t('admin:security.clamavHint')}
          value={(shown('uploads.clamavAddress') as string | undefined) ?? ''}
          onChange={(e) => {
            edit('uploads.clamavAddress', e.target.value.trim());
          }}
        />
        <CheckboxField
          label={t('admin:security.requireScan')}
          checked={shown('uploads.requireScan') === true}
          onChange={(e) => {
            edit('uploads.requireScan', e.target.checked);
          }}
        />
        {noScanner ? (
          <p role="status" className="text-sm text-destructive">
            {t('admin:security.noScanner')}
          </p>
        ) : null}
        <CheckboxField
          label={t('admin:security.identityCheck')}
          hint={t('admin:security.identityCheckHint')}
          checked={shown('security.identityCheck.enabled') === true}
          onChange={(e) => {
            edit('security.identityCheck.enabled', e.target.checked);
          }}
        />
        <Field
          label={t('admin:security.identityMethods')}
          hint={t('admin:security.identityMethodsHint')}
          required
          value={methods ?? ((stored(METHODS) as string[] | undefined) ?? []).join(', ')}
          onChange={(e) => {
            setMethods(e.target.value);
          }}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {t('common:action.save')}
          </Button>
          <SavedNote show={save.isSuccess} text={t('admin:ticketSettings.saved')} />
        </div>
      </form>

      <ConfirmDialog
        open={applying !== null}
        onOpenChange={() => {
          setApplying(null);
        }}
        title={
          applying ? t('admin:security.profile.apply', { profile: PROFILE_LABEL[applying]() }) : ''
        }
        description={t('admin:security.profile.confirm')}
        confirmLabel={t('common:action.confirm')}
        pending={apply.isPending}
        error={apply.error}
        onConfirm={() => {
          if (applying) apply.mutate(applying);
        }}
      >
        {applying &&
        SECURITY_PROFILE_VALUES[applying]['uploads.requireScan'] &&
        !stored('uploads.clamavAddress') ? (
          <p className="text-sm text-destructive">{t('admin:security.noScanner')}</p>
        ) : null}
      </ConfirmDialog>
    </section>
  );
}
