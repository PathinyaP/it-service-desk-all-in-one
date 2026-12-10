import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ConfirmDialog } from '@/components/admin';
import { Field } from '@/components/field';
import { apiSend, setReauthHandler } from '@/lib/api';
import { t } from '@/lib/i18n';

/**
 * Asks for the password when the server answers `reauth_required` to an admin change; the API
 * client then repeats the change. Mounted once in the workspace frame.
 */
export function ReauthDialog(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const finish = useRef<(confirmed: boolean) => void>(undefined);
  const close = (confirmed: boolean) => {
    setOpen(false);
    setPassword('');
    finish.current?.(confirmed);
    finish.current = undefined;
  };
  const confirm = useMutation({
    mutationFn: () => apiSend('POST', '/api/v1/auth/confirm', { password }),
    onSuccess: () => {
      close(true);
    },
    onError: () => {
      setPassword('');
    },
  });
  const { reset } = confirm;
  useEffect(() => {
    setReauthHandler(
      () =>
        new Promise((resolve) => {
          finish.current = resolve;
          reset();
          setOpen(true);
        }),
    );
    return () => {
      setReauthHandler(null);
      finish.current?.(false);
    };
  }, [reset]);

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={() => {
        close(false);
      }}
      title={t('common:reauth.title')}
      description={t('common:reauth.description')}
      confirmLabel={t('common:action.confirm')}
      pending={confirm.isPending}
      error={confirm.error}
      onConfirm={() => {
        confirm.mutate();
      }}
    >
      <Field
        label={t('common:reauth.password')}
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(e) => {
          setPassword(e.target.value);
        }}
      />
    </ConfirmDialog>
  );
}
