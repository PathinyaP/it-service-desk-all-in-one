import { sessionInfoSchema } from '@itdesk/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useState } from 'react';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { storeSession, useLogout } from '@/lib/session';
import { AuthLayout } from './auth-layout.tsx';
import { nextStepFor } from './login.tsx';

/** Second sign-in step: TOTP code or a one-time recovery code. */
export function MfaPage({ redirect }: { redirect: string | undefined }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const [code, setCode] = useState('');
  const verify = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/auth/mfa/verify', { code }, sessionInfoSchema),
    onSuccess: (info) => {
      storeSession(queryClient, info);
      void router.navigate({ to: nextStepFor(info, redirect) });
    },
    onError: () => {
      setCode('');
    },
  });

  return (
    <AuthLayout title={t('common:auth.mfa.title')} description={t('common:auth.mfa.description')}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          verify.mutate();
        }}
      >
        <FormError error={verify.error} />
        <Field
          label={t('common:auth.mfa.code')}
          hint={t('common:auth.mfa.recoveryHint')}
          autoComplete="one-time-code"
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={6}
          maxLength={32}
          autoFocus
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
          }}
        />
        <Button type="submit" disabled={verify.isPending}>
          {t('common:auth.mfa.submit')}
        </Button>
        <CancelSignIn />
      </form>
    </AuthLayout>
  );
}

/** Ends the half-finished session and goes back to the sign-in page. */
export function CancelSignIn() {
  const logout = useLogout();
  const router = useRouter();
  return (
    <Button
      type="button"
      variant="link"
      disabled={logout.isPending}
      onClick={() => {
        logout.mutate(undefined, {
          onSettled: () => {
            void router.navigate({ to: '/login', search: {} });
          },
        });
      }}
    >
      {t('common:auth.cancel')}
    </Button>
  );
}
