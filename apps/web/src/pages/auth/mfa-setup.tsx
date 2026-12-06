import {
  mfaSetupResponseSchema,
  recoveryCodesResponseSchema,
  sessionInfoSchema,
} from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { QrCode } from '@/components/qr-code';
import { Button } from '@/components/ui/button';
import { apiSend, setCsrfToken } from '@/lib/api';
import { t } from '@/lib/i18n';
import { storeSession } from '@/lib/session';
import { AuthLayout } from './auth-layout.tsx';
import { CancelSignIn } from './mfa.tsx';
import { nextStepFor } from './login.tsx';

const confirmResponseSchema = z.object({
  codes: recoveryCodesResponseSchema.shape.codes,
  session: sessionInfoSchema,
});

/** Base32 secret in groups of four for typing into an app by hand. */
export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, '$1 ');
}

/** Forced first MFA enrolment (role requires it): scan, confirm with a code, keep recovery codes. */
export function MfaSetupPage({ redirect }: { redirect: string | undefined }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [code, setCode] = useState('');
  // A query (not an effect + mutation) so StrictMode's double mount does not create two secrets.
  const setup = useQuery({
    queryKey: ['mfa-setup'],
    queryFn: () => apiSend('POST', '/api/v1/auth/mfa/setup', {}, mfaSetupResponseSchema),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const confirm = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/mfa/setup/confirm', { code }, confirmResponseSchema),
    onSuccess: ({ session }) => {
      // The session goes into the cache only after the user has seen the codes ("Done"):
      // the route guards would otherwise move on. Its new CSRF token is needed right away.
      setCsrfToken(session.csrfToken);
      setCode('');
    },
    onError: () => {
      setCode('');
    },
  });

  if (confirm.data) {
    const { codes, session } = confirm.data;
    return (
      <AuthLayout
        title={t('common:auth.mfaSetup.codesTitle')}
        description={t('common:auth.mfaSetup.codesDescription')}
      >
        <div className="grid gap-4">
          <ul
            aria-label={t('common:auth.mfaSetup.codesTitle')}
            className="grid grid-cols-2 gap-2 rounded-md border bg-muted p-3 font-mono text-sm"
          >
            {codes.map((recovery) => (
              <li key={recovery}>{recovery}</li>
            ))}
          </ul>
          <Button
            onClick={() => {
              storeSession(queryClient, session);
              void router.navigate({ to: nextStepFor(session, redirect) });
            }}
          >
            {t('common:auth.mfaSetup.codesDone')}
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('common:auth.mfaSetup.title')}
      description={t('common:auth.mfaSetup.description')}
    >
      <div className="grid gap-4">
        <FormError error={setup.error} />
        {setup.data ? (
          <>
            <div className="flex justify-center">
              <QrCode value={setup.data.uri} label={t('common:auth.mfaSetup.qrLabel')} />
            </div>
            <p className="text-sm text-muted-foreground">
              {t('common:auth.mfaSetup.manual')}{' '}
              <code className="font-mono break-all text-foreground">
                {groupSecret(setup.data.secret)}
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
              <Button type="submit" disabled={confirm.isPending}>
                {t('common:auth.mfaSetup.submit')}
              </Button>
            </form>
          </>
        ) : setup.isPending ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t('common:status.loading')}
          </p>
        ) : null}
        <CancelSignIn />
      </div>
    </AuthLayout>
  );
}
