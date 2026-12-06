import { sessionInfoSchema, type LoginRequest, type SessionInfo } from '@itdesk/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useRouter } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { storeSession } from '@/lib/session';
import { afterSignIn } from '@/lib/workspaces';
import { AuthLayout } from './auth-layout.tsx';

/** Where a session in this state continues (shared by login, MFA and the route guards). */
export function nextStepFor(info: SessionInfo, redirect: string | undefined): string {
  if (info.status === 'mfa_required') return '/login/mfa';
  if (info.status === 'mfa_setup_required') return '/login/mfa-setup';
  return afterSignIn(redirect, info.permissions);
}

export function LoginPage({ redirect }: { redirect: string | undefined }) {
  const queryClient = useQueryClient();
  const router = useRouter();
  const rememberId = useId();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const login = useMutation({
    mutationFn: () =>
      // The server validates and answers with a translated problem; no second check here.
      apiSend(
        'POST',
        '/api/v1/auth/login',
        { email, password, rememberMe } satisfies LoginRequest,
        sessionInfoSchema,
      ),
    onSuccess: (info) => {
      storeSession(queryClient, info);
      // MFA steps keep the original target in the URL for the final redirect.
      const next = nextStepFor(info, redirect);
      void router.navigate({
        to: next,
        ...(info.status === 'ok' ? {} : { search: { redirect } }),
      });
    },
    onError: () => {
      setPassword('');
    },
  });

  return (
    <AuthLayout title={t('common:auth.login.title')}>
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate();
        }}
      >
        <FormError error={login.error} />
        <Field
          label={t('common:auth.email')}
          type="email"
          autoComplete="username"
          required
          autoFocus
          value={email}
          onChange={(event) => {
            setEmail(event.target.value);
          }}
        />
        <Field
          label={t('common:auth.password')}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <div className="flex items-center justify-between gap-2 text-sm">
          <label htmlFor={rememberId} className="flex items-center gap-2">
            <input
              id={rememberId}
              type="checkbox"
              className="size-4 accent-primary"
              checked={rememberMe}
              onChange={(event) => {
                setRememberMe(event.target.checked);
              }}
            />
            {t('common:auth.login.rememberMe')}
          </label>
          <Link to="/forgot-password" className="text-primary underline-offset-4 hover:underline">
            {t('common:auth.login.forgot')}
          </Link>
        </div>
        <Button type="submit" disabled={login.isPending}>
          {login.isPending ? t('common:auth.login.submitting') : t('common:auth.login.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}
