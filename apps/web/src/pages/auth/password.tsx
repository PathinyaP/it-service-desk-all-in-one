import { PASSWORD_ISSUES } from '@itdesk/shared';
import { useMutation } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { Field } from '@/components/field';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { ApiError, apiSend } from '@/lib/api';
import { t } from '@/lib/i18n';
import { AuthLayout } from './auth-layout.tsx';

type PasswordIssue = (typeof PASSWORD_ISSUES)[number];

function issueText(issue: PasswordIssue): string {
  switch (issue) {
    case 'too_short':
      return t('common:auth.passwordRules.issue.tooShort');
    case 'too_long':
      return t('common:auth.passwordRules.issue.tooLong');
    case 'too_common':
      return t('common:auth.passwordRules.issue.tooCommon');
    case 'contains_identity':
      return t('common:auth.passwordRules.issue.containsIdentity');
  }
}

/** Which password rules failed, from a `weak_password` problem (unknown entries are skipped). */
export function passwordIssues(error: unknown): PasswordIssue[] {
  if (!(error instanceof ApiError) || error.code !== 'weak_password') return [];
  const issues = error.extensions['issues'];
  if (!Array.isArray(issues)) return [];
  return issues.filter((i): i is PasswordIssue => PASSWORD_ISSUES.includes(i as PasswordIssue));
}

/** The password rules a `weak_password` answer says failed; nothing for other errors. */
export function PasswordIssueList({ error }: { error: unknown }) {
  const issues = passwordIssues(error);
  if (issues.length === 0) return null;
  return (
    <ul className="list-disc ps-5 text-sm text-destructive">
      {issues.map((issue) => (
        <li key={issue}>{issueText(issue)}</li>
      ))}
    </ul>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const forgot = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/auth/password/forgot', { email }),
  });

  return (
    <AuthLayout
      title={t('common:auth.forgot.title')}
      description={t('common:auth.forgot.description')}
    >
      {forgot.isSuccess ? (
        <div className="grid gap-4">
          {/* Same answer whether or not the address is known (no account enumeration). */}
          <p role="status">{t('common:auth.forgot.sent')}</p>
          <BackToLogin />
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            forgot.mutate();
          }}
        >
          <FormError error={forgot.error} />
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
          <Button type="submit" disabled={forgot.isPending}>
            {t('common:auth.forgot.submit')}
          </Button>
          <BackToLogin />
        </form>
      )}
    </AuthLayout>
  );
}

/** Reads `#token=` once and removes it from the address bar and history. */
function useResetToken(): string {
  const [token] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '',
  );
  useEffect(() => {
    if (window.location.hash) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, []);
  return token;
}

export function ResetPasswordPage() {
  const token = useResetToken();
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const reset = useMutation({
    mutationFn: () =>
      apiSend('POST', '/api/v1/auth/password/reset', { token, newPassword: password }),
  });

  if (!token) {
    return (
      <AuthLayout title={t('common:auth.reset.title')}>
        <div className="grid gap-4">
          <p role="alert">{t('errors:invalid_reset_token')}</p>
          <Button asChild variant="outline">
            <Link to="/forgot-password">{t('common:auth.reset.requestNew')}</Link>
          </Button>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('common:auth.reset.title')}
      description={t('common:auth.reset.description')}
    >
      {reset.isSuccess ? (
        <div className="grid gap-4">
          <p role="status">{t('common:auth.reset.done')}</p>
          <Button asChild>
            <Link to="/login" search={{}}>
              {t('common:auth.login.submit')}
            </Link>
          </Button>
        </div>
      ) : (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const differs = password !== repeat;
            setMismatch(differs);
            if (!differs) reset.mutate();
          }}
        >
          <FormError error={reset.error} />
          <PasswordIssueList error={reset.error} />
          <Field
            label={t('common:auth.reset.newPassword')}
            hint={t('common:auth.passwordRules.hint')}
            type="password"
            autoComplete="new-password"
            required
            autoFocus
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
            }}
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
          <Button type="submit" disabled={reset.isPending}>
            {t('common:auth.reset.submit')}
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

function BackToLogin() {
  return (
    <Button asChild variant="link">
      <Link to="/login" search={{}}>
        {t('common:auth.backToLogin')}
      </Link>
    </Button>
  );
}
