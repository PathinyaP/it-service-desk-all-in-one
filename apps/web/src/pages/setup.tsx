import {
  sessionInfoSchema,
  settingViewSchema,
  type MailTestResult,
  type SetupAdminRequest,
  type SettingView,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { CircleCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { z } from 'zod';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { MailChannelFields } from '@/components/mail-channel-form';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { apiGet, apiSend } from '@/lib/api';
import { brandingQuery } from '@/lib/branding';
import { t } from '@/lib/i18n';
import { languagesQuery } from '@/lib/languages';
import {
  channelForm,
  channelInput,
  createChannel,
  testChannel,
  type ChannelForm,
} from '@/lib/mail';
import { storeSession } from '@/lib/session';
import {
  browserTimeZone,
  ORGANISATION_SETTINGS,
  SETUP_KEY,
  SETUP_ORGANISATION_PATH,
  timeZoneOptions,
} from '@/lib/setup';
import { AuthLayout } from './auth/auth-layout.tsx';
import { nextStepFor } from './auth/login.tsx';
import { PasswordIssueList } from './auth/password.tsx';

function StepLabel({ step }: { step: 1 | 2 | 3 }) {
  return (
    <span className="block text-xs font-medium tracking-wide text-muted-foreground uppercase">
      {t('common:setup.step', { step, total: 3 })}
    </span>
  );
}

/** Step 1 (first run, no session): the setup code and the first administrator. */
export function SetupAdminPage() {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [form, setForm] = useState({ setupCode: '', displayName: '', email: '', password: '' });
  const [repeat, setRepeat] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const create = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/setup/admin', form satisfies SetupAdminRequest, sessionInfoSchema),
    onSuccess: (info) => {
      queryClient.setQueryData(SETUP_KEY, { required: false });
      storeSession(queryClient, info);
      // Admins must enrol MFA first; the wizard continues after it.
      void router.navigate({
        to: nextStepFor(info, SETUP_ORGANISATION_PATH),
        ...(info.status === 'ok' ? {} : { search: { redirect: SETUP_ORGANISATION_PATH } }),
      });
    },
  });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setForm((current) => ({ ...current, [key]: event.target.value }));
  };

  return (
    <AuthLayout
      title={t('common:setup.admin.title')}
      description={
        <>
          <StepLabel step={1} />
          {t('common:setup.admin.description')}
        </>
      }
    >
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          const differs = form.password !== repeat;
          setMismatch(differs);
          if (!differs) create.mutate();
        }}
      >
        <FormError error={create.error} />
        <PasswordIssueList error={create.error} />
        <Field
          label={t('common:setup.admin.code')}
          hint={t('common:setup.admin.codeHint')}
          autoComplete="off"
          spellCheck={false}
          required
          autoFocus
          className="font-mono"
          value={form.setupCode}
          onChange={set('setupCode')}
        />
        <Field
          label={t('common:setup.admin.name')}
          autoComplete="name"
          required
          value={form.displayName}
          onChange={set('displayName')}
        />
        <Field
          label={t('common:auth.email')}
          type="email"
          autoComplete="username"
          required
          value={form.email}
          onChange={set('email')}
        />
        <Field
          label={t('common:auth.password')}
          hint={t('common:auth.passwordRules.hint')}
          type="password"
          autoComplete="new-password"
          required
          value={form.password}
          onChange={set('password')}
        />
        <Field
          label={t('common:auth.reset.repeat')}
          type="password"
          autoComplete="new-password"
          required
          aria-invalid={mismatch || undefined}
          value={repeat}
          onChange={(event) => {
            setRepeat(event.target.value);
          }}
        />
        {mismatch ? (
          <p role="alert" className="text-sm text-destructive">
            {t('common:auth.reset.mismatch')}
          </p>
        ) : null}
        <Button type="submit" disabled={create.isPending}>
          {t('common:setup.admin.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

const settingsListSchema = z.array(settingViewSchema);

function valueOf(settings: readonly SettingView[], key: string): string | undefined {
  const value = settings.find((s) => s.key === key)?.value;
  return typeof value === 'string' ? value : undefined;
}

/**
 * Step 2 (signed-in admin): organisation name, default language and time zone; then step 3, the
 * optional outgoing email channel (ADR-006).
 */
export function SetupOrganisationPage() {
  const [stage, setStage] = useState<'organisation' | 'email' | 'done'>('organisation');
  const settings = useQuery({
    queryKey: ['settings'],
    queryFn: ({ signal }) => apiGet('/api/v1/settings', settingsListSchema, signal),
  });

  if (stage !== 'organisation') {
    return (
      <AuthLayout
        title={t('common:setup.email.title')}
        description={
          <>
            <StepLabel step={3} />
            {t('common:setup.email.description')}
          </>
        }
      >
        {stage === 'email' ? (
          <SetupEmail
            onDone={() => {
              setStage('done');
            }}
          />
        ) : (
          <SetupDone />
        )}
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('common:setup.organisation.title')}
      description={
        <>
          <StepLabel step={2} />
          {t('common:setup.organisation.description')}
        </>
      }
    >
      {settings.data ? (
        <OrganisationForm
          settings={settings.data}
          onSaved={() => {
            setStage('email');
          }}
        />
      ) : (
        <>
          <FormError error={settings.error} />
          {settings.isPending ? <p role="status">{t('common:status.loading')}</p> : null}
        </>
      )}
    </AuthLayout>
  );
}

function OrganisationForm({
  settings,
  onSaved,
}: {
  settings: readonly SettingView[];
  onSaved: () => void;
}) {
  const queryClient = useQueryClient();
  const languages = useQuery(languagesQuery).data?.languages ?? [];
  const languageId = useId();
  const zoneId = useId();
  const [orgName, setOrgName] = useState(() => valueOf(settings, 'general.orgName') ?? '');
  const [locale, setLocale] = useState(() => valueOf(settings, 'general.defaultLocale') ?? 'en');
  // A first run still has the shipped default zone; the browser's is a better first guess.
  const [timeZone, setTimeZone] = useState(() => {
    const saved = settings.find((s) => s.key === 'general.timeZone');
    return (
      (saved?.isDefault ? browserTimeZone() : undefined) ??
      valueOf(settings, 'general.timeZone') ??
      'UTC'
    );
  });
  const save = useMutation({
    mutationFn: async () => {
      const values: Record<(typeof ORGANISATION_SETTINGS)[number], string> = {
        'general.orgName': orgName.trim(),
        'general.defaultLocale': locale,
        'general.timeZone': timeZone,
      };
      for (const key of ORGANISATION_SETTINGS) {
        await apiSend('PUT', `/api/v1/settings/${key}`, { value: values[key] });
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: brandingQuery.queryKey });
      void queryClient.invalidateQueries({ queryKey: languagesQuery.queryKey });
      onSaved();
    },
  });

  const selectClass = 'h-9 w-full rounded-md border bg-background px-3 text-sm';
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FormError error={save.error} />
      <Field
        label={t('common:setup.organisation.name')}
        hint={t('common:setup.organisation.nameHint')}
        autoComplete="organization"
        required
        maxLength={200}
        autoFocus
        value={orgName}
        onChange={(event) => {
          setOrgName(event.target.value);
        }}
      />
      <div className="grid gap-2">
        <Label htmlFor={languageId}>{t('common:setup.organisation.language')}</Label>
        <select
          id={languageId}
          className={selectClass}
          value={locale}
          onChange={(event) => {
            setLocale(event.target.value);
          }}
        >
          {languages.map((language) => (
            <option key={language.code} value={language.code} lang={language.code}>
              {language.nativeName}
            </option>
          ))}
        </select>
      </div>
      <div className="grid gap-2">
        <Label htmlFor={zoneId}>{t('common:setup.organisation.timeZone')}</Label>
        <select
          id={zoneId}
          className={selectClass}
          value={timeZone}
          onChange={(event) => {
            setTimeZone(event.target.value);
          }}
        >
          {timeZoneOptions(timeZone).map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </div>
      <Button type="submit" disabled={save.isPending}>
        {t('common:setup.organisation.submit')}
      </Button>
      <Button asChild variant="link">
        <Link to="/admin">{t('common:setup.organisation.skip')}</Link>
      </Button>
    </form>
  );
}

/** Step 3: an outgoing email channel (SMTP or Microsoft Graph) and a test message; skippable. */
function SetupEmail({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState<ChannelForm>(() => ({
    ...channelForm(null, 'SMTP'),
    name: t('common:setup.email.defaultName'),
    direction: 'OUT',
  }));
  const [to, setTo] = useState('');
  const [result, setResult] = useState<MailTestResult | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const { id } = await createChannel(channelInput(form)).then((r) =>
        z.object({ id: z.string() }).parse(r),
      );
      return testChannel(id, to.trim());
    },
    onSuccess: setResult,
  });

  if (result) {
    return (
      <div className="grid gap-4">
        <p role="status" className={result.ok ? 'text-sm' : 'text-sm text-destructive'}>
          {result.ok
            ? t('common:setup.email.ok')
            : t('common:setup.email.failed', { error: result.error ?? '' })}
        </p>
        <Button onClick={onDone}>{t('common:setup.email.continue')}</Button>
      </div>
    );
  }
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <FormError error={save.error} />
      <MailChannelFields
        form={form}
        onChange={(patch) => {
          setForm((f) => ({ ...f, ...patch }));
        }}
        kinds={['SMTP', 'GRAPH_MAIL']}
        kindLocked={false}
        secretSet={false}
        routing={false}
      />
      <Field
        label={t('common:setup.email.testTo')}
        hint={t('common:setup.email.testToHint')}
        type="email"
        value={to}
        onChange={(event) => {
          setTo(event.target.value);
        }}
      />
      <Button type="submit" disabled={save.isPending}>
        {t('common:setup.email.submit')}
      </Button>
      <Button type="button" variant="link" onClick={onDone}>
        {t('common:setup.email.skip')}
      </Button>
    </form>
  );
}

/** Setup finished: what to do next (those admin pages arrive in later milestones). */
function SetupDone() {
  return (
    <div className="grid gap-4">
      <p role="status" className="flex items-center gap-2 font-medium">
        <CircleCheck className="size-5 text-primary" aria-hidden="true" />
        {t('common:setup.done.title')}
      </p>
      <div className="grid gap-2 text-sm">
        <p>{t('common:setup.done.next')}</p>
        <ul className="list-disc space-y-1 ps-5 text-muted-foreground">
          <li>{t('common:setup.done.users')}</li>
          <li>{t('common:setup.done.branding')}</li>
          <li>{t('common:setup.done.email')}</li>
          <li>{t('common:setup.done.sampleData')}</li>
        </ul>
      </div>
      <Button asChild>
        <Link to="/admin">{t('common:setup.done.open')}</Link>
      </Button>
    </div>
  );
}
