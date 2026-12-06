import type { passwordChangeRequestSchema } from '@itdesk/shared';
import {
  mfaSetupResponseSchema,
  notificationPreferencesSchema,
  recoveryCodesResponseSchema,
  sessionInfoSchema,
  type NotificationPreferences,
  type Profile,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { z } from 'zod';
import {
  Badge,
  ConfirmDialog,
  DataTable,
  SavedNote,
  SelectField,
  td,
  th,
} from '@/components/admin';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { QrCode } from '@/components/qr-code';
import { Button } from '@/components/ui/button';
import { apiSend, setCsrfToken } from '@/lib/api';
import { t } from '@/lib/i18n';
import { languagesQuery, storeLocale } from '@/lib/languages';
import {
  notificationRows,
  notificationsQuery,
  profileQuery,
  saveProfile,
  withSwitch,
} from '@/lib/profile';
import { SESSION_KEY, storeSession } from '@/lib/session';
import { timeZoneOptions } from '@/lib/setup';
import { groupSecret } from '@/pages/auth/mfa-setup';
import { PasswordIssueList } from '@/pages/auth/password';

const confirmResponseSchema = z.object({
  codes: recoveryCodesResponseSchema.shape.codes,
  session: sessionInfoSchema,
});

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-4 rounded-lg border p-4">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

/** `/profile`: any signed-in user — details, language and zone, notifications, password, MFA. */
export function ProfilePage(): React.JSX.Element {
  const profile = useQuery(profileQuery);
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <h1 className="text-2xl font-semibold">{t('common:profile.title')}</h1>
      <FormError error={profile.error} />
      {profile.data ? (
        <>
          <DetailsSection key={`d-${profile.data.id}`} profile={profile.data} />
          <RegionSection key={`r-${profile.data.id}`} profile={profile.data} />
          <NotificationsSection />
          <PasswordSection />
          <MfaSection profile={profile.data} />
        </>
      ) : profile.isPending ? (
        <p role="status">{t('common:status.loading')}</p>
      ) : null}
    </div>
  );
}

function useProfileSaved() {
  const queryClient = useQueryClient();
  return (next: Profile) => {
    queryClient.setQueryData(profileQuery.queryKey, next);
    // Name, language and zone also live in the session the shell reads.
    void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
  };
}

function ReadOnly({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="grid gap-1">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd>{value ?? t('common:profile.none')}</dd>
    </div>
  );
}

function DetailsSection({ profile }: { profile: Profile }) {
  const saved = useProfileSaved();
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [phone, setPhone] = useState(profile.phone ?? '');
  const save = useMutation({
    mutationFn: () => saveProfile({ displayName, phone }),
    onSuccess: saved,
  });
  return (
    <Section title={t('common:profile.details.title')}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <FormError error={save.error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('common:profile.field.displayName')}
            required
            maxLength={200}
            autoComplete="name"
            value={displayName}
            onChange={(event) => {
              setDisplayName(event.target.value);
              save.reset();
            }}
          />
          <Field
            label={t('common:profile.field.phone')}
            type="tel"
            maxLength={50}
            autoComplete="tel"
            value={phone}
            onChange={(event) => {
              setPhone(event.target.value);
              save.reset();
            }}
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {t('common:action.save')}
          </Button>
          <SavedNote show={save.isSuccess} text={t('common:profile.saved')} />
        </div>
      </form>
      <dl className="grid gap-4 border-t pt-4 sm:grid-cols-2">
        <ReadOnly label={t('common:auth.email')} value={profile.email} />
        <ReadOnly label={t('common:profile.field.jobTitle')} value={profile.jobTitle} />
        <ReadOnly label={t('common:profile.field.department')} value={profile.departmentName} />
        <ReadOnly label={t('common:profile.field.location')} value={profile.locationName} />
        <ReadOnly label={t('common:profile.field.manager')} value={profile.managerName} />
        <ReadOnly
          label={t('common:profile.field.roles')}
          value={profile.roles.length > 0 ? profile.roles.map((r) => r.name).join(', ') : null}
        />
        <ReadOnly
          label={t('common:profile.field.teams')}
          value={profile.teams.length > 0 ? profile.teams.map((r) => r.name).join(', ') : null}
        />
      </dl>
      <p className="text-sm text-muted-foreground">{t('common:profile.details.hint')}</p>
    </Section>
  );
}

function RegionSection({ profile }: { profile: Profile }) {
  const saved = useProfileSaved();
  const languages = useQuery(languagesQuery).data?.languages ?? [];
  const [locale, setLocale] = useState(profile.locale);
  const [timeZone, setTimeZone] = useState(profile.timeZone);
  const save = useMutation({
    mutationFn: () => saveProfile({ locale, timeZone }),
    onSuccess: (next) => {
      if (next.locale !== profile.locale) {
        // The device follows the profile; reload so every text is in the new language.
        storeLocale(next.locale);
        window.location.reload();
        return;
      }
      saved(next);
    },
  });
  const languageOptions: [string, string][] = languages.map((l) => [l.code, l.nativeName]);
  if (!languageOptions.some(([code]) => code === locale)) languageOptions.push([locale, locale]);
  return (
    <Section title={t('common:profile.region.title')}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          save.mutate();
        }}
      >
        <FormError error={save.error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            label={t('common:profile.region.language')}
            hint={t('common:profile.region.reload')}
            options={languageOptions}
            value={locale}
            onChange={(event) => {
              setLocale(event.target.value);
              save.reset();
            }}
          />
          <SelectField
            label={t('common:profile.region.timeZone')}
            hint={t('common:profile.region.hint')}
            options={timeZoneOptions(timeZone).map((zone) => [zone, zone])}
            value={timeZone}
            onChange={(event) => {
              setTimeZone(event.target.value);
              save.reset();
            }}
          />
        </div>
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={save.isPending}>
            {t('common:action.save')}
          </Button>
          <SavedNote show={save.isSuccess} text={t('common:profile.saved')} />
        </div>
      </form>
    </Section>
  );
}

function NotificationsSection() {
  const query = useQuery(notificationsQuery);
  return (
    <Section title={t('common:profile.notify.title')}>
      <p className="text-sm text-muted-foreground">{t('common:profile.notify.description')}</p>
      <FormError error={query.error} />
      {query.data ? <NotificationsForm initial={query.data} /> : null}
    </Section>
  );
}

function NotificationsForm({ initial }: { initial: NotificationPreferences }) {
  const queryClient = useQueryClient();
  const [prefs, setPrefs] = useState(initial);
  const save = useMutation({
    mutationFn: () =>
      apiSend('PUT', '/api/v1/me/notifications', prefs, notificationPreferencesSchema),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: notificationsQuery.queryKey });
    },
  });
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate();
      }}
    >
      <DataTable label={t('common:profile.notify.title')}>
        <thead>
          <tr>
            <th className={th}>{t('common:profile.notify.column.event')}</th>
            <th className={`${th} text-center`}>{t('common:profile.notify.column.email')}</th>
            <th className={`${th} text-center`}>{t('common:profile.notify.column.inApp')}</th>
          </tr>
        </thead>
        <tbody>
          {notificationRows(prefs).map(({ event, switches }) => {
            const label = t(`common:profile.notify.event.${event}`);
            return (
              <tr key={event}>
                <td className={td}>{label}</td>
                {switches.map(({ channel, on }) => (
                  <td key={channel} className={`${td} text-center`}>
                    <input
                      type="checkbox"
                      className="size-4 accent-primary"
                      aria-label={`${label}: ${
                        channel === 'email'
                          ? t('common:profile.notify.column.email')
                          : t('common:profile.notify.column.inApp')
                      }`}
                      checked={on}
                      onChange={(e) => {
                        save.reset();
                        setPrefs(withSwitch(prefs, channel, event, e.target.checked));
                      }}
                    />
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </DataTable>
      <FormError error={save.error} />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          {t('common:action.save')}
        </Button>
        <SavedNote show={save.isSuccess} text={t('common:profile.notify.saved')} />
      </div>
    </form>
  );
}

function PasswordSection() {
  const [currentPassword, setCurrent] = useState('');
  const [newPassword, setNext] = useState('');
  const change = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/password/change', {
        currentPassword,
        newPassword,
      } satisfies z.input<typeof passwordChangeRequestSchema>),
    onSuccess: () => {
      setCurrent('');
      setNext('');
    },
  });
  return (
    <Section title={t('common:profile.password.title')}>
      <form
        className="grid max-w-md gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          change.mutate();
        }}
      >
        <FormError error={change.error} />
        <PasswordIssueList error={change.error} />
        <Field
          label={t('common:profile.password.current')}
          type="password"
          autoComplete="current-password"
          required
          value={currentPassword}
          onChange={(event) => {
            setCurrent(event.target.value);
            change.reset();
          }}
        />
        <Field
          label={t('common:profile.password.new')}
          type="password"
          autoComplete="new-password"
          required
          hint={t('common:auth.passwordRules.hint')}
          value={newPassword}
          onChange={(event) => {
            setNext(event.target.value);
            change.reset();
          }}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" disabled={change.isPending}>
            {t('common:profile.password.submit')}
          </Button>
          <SavedNote show={change.isSuccess} text={t('common:profile.password.done')} />
        </div>
      </form>
    </Section>
  );
}

type MfaAction = 'setup' | 'codes' | 'off';

function MfaSection({ profile }: { profile: Profile }) {
  const queryClient = useQueryClient();
  const [action, setAction] = useState<MfaAction | null>(null);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [offDone, setOffDone] = useState(false);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: profileQuery.queryKey });
    void queryClient.invalidateQueries({ queryKey: SESSION_KEY });
  };
  const start = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/mfa/setup', { password }, mfaSetupResponseSchema),
    onSuccess: () => {
      setAction(null);
      setPassword('');
    },
  });
  const confirm = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/mfa/setup/confirm', { code }, confirmResponseSchema),
    onSuccess: (result) => {
      // A new factor rotates the session: its CSRF token is needed at once.
      setCsrfToken(result.session.csrfToken);
      storeSession(queryClient, result.session);
      start.reset();
      setCode('');
      setCodes(result.codes);
      refresh();
    },
    onError: () => {
      setCode('');
    },
  });
  const newCodes = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/mfa/recovery-codes', { password }, recoveryCodesResponseSchema),
    onSuccess: (result) => {
      setAction(null);
      setPassword('');
      setCodes(result.codes);
      refresh();
    },
  });
  const off = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/auth/mfa/disable', { password }),
    onSuccess: () => {
      setAction(null);
      setPassword('');
      setOffDone(true);
      refresh();
    },
  });
  const pending = action === 'setup' ? start : action === 'codes' ? newCodes : off;
  const open = (next: MfaAction) => {
    start.reset();
    newCodes.reset();
    off.reset();
    setOffDone(false);
    setPassword('');
    setAction(next);
  };

  return (
    <Section title={t('common:profile.mfa.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={profile.mfaEnrolled ? 'good' : 'neutral'}>
          {profile.mfaEnrolled ? t('common:profile.mfa.on') : t('common:profile.mfa.off')}
        </Badge>
        {profile.mfaEnrolled ? (
          <span className="text-sm text-muted-foreground">
            {t('common:profile.mfa.codesLeft', { count: profile.recoveryCodesLeft })}
          </span>
        ) : null}
      </div>
      {profile.mfaRequired ? (
        <p className="text-sm text-muted-foreground">{t('common:profile.mfa.required')}</p>
      ) : null}
      {offDone ? (
        <p role="status" className="text-sm">
          {t('common:profile.mfa.offDone')}
        </p>
      ) : null}

      {codes ? (
        <div className="grid gap-3">
          <p className="font-medium">{t('common:auth.mfaSetup.codesTitle')}</p>
          <p className="text-sm text-muted-foreground">
            {t('common:auth.mfaSetup.codesDescription')}
          </p>
          <ul
            aria-label={t('common:auth.mfaSetup.codesTitle')}
            className="grid max-w-md grid-cols-2 gap-2 rounded-md border bg-muted p-3 font-mono text-sm"
          >
            {codes.map((recovery) => (
              <li key={recovery}>{recovery}</li>
            ))}
          </ul>
          <div>
            <Button
              onClick={() => {
                setCodes(null);
              }}
            >
              {t('common:profile.mfa.codesDone')}
            </Button>
          </div>
        </div>
      ) : start.data ? (
        <div className="grid max-w-md gap-4">
          <p className="text-sm text-muted-foreground">{t('common:profile.mfa.scan')}</p>
          <div className="flex justify-center">
            <QrCode value={start.data.uri} label={t('common:auth.mfaSetup.qrLabel')} />
          </div>
          <p className="text-sm text-muted-foreground">
            {t('common:auth.mfaSetup.manual')}{' '}
            <code className="font-mono break-all text-foreground">
              {groupSecret(start.data.secret)}
            </code>
          </p>
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              confirm.mutate();
            }}
          >
            <FormError error={confirm.error} />
            <Field
              label={t('common:auth.mfaSetup.code')}
              autoComplete="one-time-code"
              inputMode="numeric"
              pattern="[0-9]{6}"
              required
              maxLength={6}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
              }}
            />
            <div className="flex gap-2">
              <Button type="submit" disabled={confirm.isPending}>
                {t('common:auth.mfaSetup.submit')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  start.reset();
                  confirm.reset();
                }}
              >
                {t('common:action.cancel')}
              </Button>
            </div>
          </form>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {profile.mfaEnrolled ? (
            <>
              <Button
                variant="outline"
                onClick={() => {
                  open('codes');
                }}
              >
                {t('common:profile.mfa.newCodes')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  open('setup');
                }}
              >
                {t('common:profile.mfa.reset')}
              </Button>
              {profile.mfaRequired ? null : (
                <Button
                  variant="destructive"
                  onClick={() => {
                    open('off');
                  }}
                >
                  {t('common:profile.mfa.turnOff')}
                </Button>
              )}
            </>
          ) : (
            <Button
              onClick={() => {
                open('setup');
              }}
            >
              {t('common:profile.mfa.setup')}
            </Button>
          )}
        </div>
      )}

      <ConfirmDialog
        open={action !== null}
        onOpenChange={(next) => {
          if (!next) setAction(null);
        }}
        title={
          action === 'off'
            ? t('common:profile.mfa.turnOff')
            : action === 'codes'
              ? t('common:profile.mfa.newCodes')
              : profile.mfaEnrolled
                ? t('common:profile.mfa.reset')
                : t('common:profile.mfa.setup')
        }
        description={
          action === 'off'
            ? t('common:profile.mfa.offConfirm')
            : action === 'codes'
              ? t('common:profile.mfa.codesConfirm')
              : t('common:profile.mfa.passwordPrompt')
        }
        confirmLabel={t('common:action.confirm')}
        destructive={action === 'off'}
        pending={pending.isPending}
        error={pending.error}
        onConfirm={() => {
          pending.mutate();
        }}
      >
        <Field
          label={t('common:auth.password')}
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
      </ConfirmDialog>
    </Section>
  );
}
