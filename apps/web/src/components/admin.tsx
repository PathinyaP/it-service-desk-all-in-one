import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { useId, useState, type ComponentProps, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FormError } from '@/components/form-error';
import { usersQuery } from '@/lib/admin';
import { t } from '@/lib/i18n';
import { cn } from '@/lib/utils';

// Small building blocks of the admin pages: plain HTML controls styled like shadcn/ui.

export function PageHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-2xl font-semibold">{title}</h1>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none';

/** Labelled native select. `options` are `[value, label]`. */
export function SelectField({
  label,
  hint,
  options,
  className,
  ...props
}: ComponentProps<'select'> & {
  label: string;
  hint?: ReactNode;
  options: readonly (readonly [string, string])[];
}) {
  const id = useId();
  return (
    <div className={cn('grid gap-2', className)}>
      <Label htmlFor={id}>{label}</Label>
      <select
        id={id}
        className={selectClass}
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        {...props}
      >
        {options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
      {hint ? (
        <p id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function CheckboxField({
  label,
  hint,
  className,
  ...props
}: Omit<ComponentProps<'input'>, 'type'> & { label: ReactNode; hint?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn('flex items-start gap-2', className)}>
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 accent-primary"
        {...(hint ? { 'aria-describedby': `${id}-hint` } : {})}
        {...props}
      />
      <div className="grid gap-0.5">
        <label htmlFor={id} className="text-sm leading-tight">
          {label}
        </label>
        {hint ? (
          <span id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export function Badge({
  tone = 'neutral',
  children,
}: {
  tone?: 'neutral' | 'good' | 'warn' | 'bad';
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium',
        tone === 'neutral' && 'bg-muted text-muted-foreground',
        tone === 'good' && 'border-green-600/30 bg-green-600/10 text-green-800 dark:text-green-300',
        tone === 'warn' && 'border-amber-600/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
        tone === 'bad' && 'border-destructive/40 bg-destructive/10 text-destructive',
      )}
    >
      {children}
    </span>
  );
}

/** Table frame: scrolls sideways on small screens. */
export function DataTable({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div className="overflow-x-auto rounded-md border">
      <table className="w-full text-left text-sm" aria-label={label}>
        {children}
      </table>
    </div>
  );
}

export const th = 'border-b bg-muted/50 px-3 py-2 font-medium text-muted-foreground';
export const td = 'border-b px-3 py-2 align-top';

/** Status line after a save. Always in the page: screen readers miss a live region added with its text. */
export function SavedNote({ show, text }: { show: boolean; text: string }) {
  return (
    <p role="status" className={show ? 'text-sm text-green-700 dark:text-green-400' : 'sr-only'}>
      {show ? text : null}
    </p>
  );
}

/** A dialog that asks before an action; shows the action's error inside. */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  destructive,
  pending,
  error,
  onConfirm,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  pending?: boolean;
  error?: unknown;
  onConfirm: () => void;
  children?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">{title}</DialogTitle>
        {description ? (
          <DialogDescription className="text-sm text-muted-foreground">
            {description}
          </DialogDescription>
        ) : null}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            // React events bubble through portals: keep an outer form from submitting too.
            event.stopPropagation();
            onConfirm();
          }}
        >
          <FormError error={error} />
          {children}
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                onOpenChange(false);
              }}
            >
              {t('common:action.cancel')}
            </Button>
            <Button
              type="submit"
              variant={destructive ? 'destructive' : 'default'}
              disabled={pending}
            >
              {confirmLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface PickedUser {
  id: string;
  displayName: string;
}

/**
 * Pick one user by typing a name or email (active users, first 8 matches). `value` null = none.
 */
export function UserPicker({
  label,
  hint,
  value,
  onChange,
  excludeIds = [],
}: {
  label: string;
  hint?: ReactNode;
  value: PickedUser | null;
  onChange: (user: PickedUser | null) => void;
  excludeIds?: readonly string[];
}) {
  const id = useId();
  const [term, setTerm] = useState('');
  const search = term.trim();
  const results = useQuery({
    ...usersQuery({ search, active: 'true', pageSize: 8 }),
    enabled: search.length >= 2,
  });
  const options = (results.data?.items ?? []).filter((u) => !excludeIds.includes(u.id));

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {value ? (
        <div className="flex h-9 items-center justify-between rounded-md border px-3 text-sm">
          <span>{value.displayName}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t('admin:picker.clear')}
            onClick={() => {
              onChange(null);
            }}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <>
          <Input
            id={id}
            type="search"
            autoComplete="off"
            placeholder={t('admin:picker.search')}
            value={term}
            onChange={(event) => {
              setTerm(event.target.value);
            }}
          />
          {search.length >= 2 && results.data ? (
            <ul className="grid max-h-56 overflow-y-auto rounded-md border" aria-label={label}>
              {options.length === 0 ? (
                <li className="px-3 py-2 text-sm text-muted-foreground">
                  {t('admin:picker.noResults')}
                </li>
              ) : (
                options.map((user) => (
                  <li key={user.id}>
                    <button
                      type="button"
                      className="w-full px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                      onClick={() => {
                        onChange({ id: user.id, displayName: user.displayName });
                        setTerm('');
                      }}
                    >
                      <span className="font-medium">{user.displayName}</span>
                      {user.email ? (
                        <span className="ml-2 text-muted-foreground">{user.email}</span>
                      ) : null}
                    </button>
                  </li>
                ))
              )}
            </ul>
          ) : null}
        </>
      )}
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

/** Date and time in the user's time zone (from their profile); "Never" for null. */
export function formatDateTime(iso: string | null, timeZone: string): string {
  if (!iso) return t('admin:users.never');
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone,
    }).format(new Date(iso));
  } catch {
    return new Date(iso).toISOString();
  }
}
