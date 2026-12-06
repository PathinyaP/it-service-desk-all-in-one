import { CircleAlert } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { t } from '@/lib/i18n';

/**
 * Error box for a form. The server already translates problem titles into the user's language,
 * so its message is shown; network failures get a generic text.
 */
export function FormError({ error }: { error: unknown }) {
  if (!error) return null;
  const message = error instanceof ApiError ? error.message : t('common:error.network');
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
