import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Bell } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FormError } from '@/components/form-error';
import { Button } from '@/components/ui/button';
import { t } from '@/lib/i18n';
import { inboxQuery, markAllRead, markRead, useInboxLive } from '@/lib/notifications';
import { cn } from '@/lib/utils';

/** Header bell (FR-NTF-1): unread count, newest notifications, live updates. */
export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const inbox = useQuery(inboxQuery);
  useInboxLive();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['notifications'] });
  const readOne = useMutation({ mutationFn: markRead, onSettled: refresh });
  const readAll = useMutation({ mutationFn: markAllRead, onSettled: refresh });
  const unread = inbox.data?.unread ?? 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onClick = (event: MouseEvent) => {
      if (panel.current && !panel.current.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const label =
    unread > 0
      ? t('common:notifications.openUnread', { count: unread })
      : t('common:notifications.open');

  return (
    <div className="relative" ref={panel}>
      <Button
        variant="ghost"
        size="icon"
        aria-label={label}
        title={label}
        aria-expanded={open}
        onClick={() => {
          setOpen((value) => !value);
        }}
      >
        <Bell aria-hidden="true" />
        {unread > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-0.5 right-0.5 min-w-4 rounded-full bg-destructive px-1 text-[10px] leading-4 text-white"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        ) : null}
      </Button>
      {open ? (
        <div
          role="dialog"
          aria-label={t('common:notifications.title')}
          className="absolute right-0 z-40 mt-1 w-80 max-w-[calc(100vw-2rem)] rounded-md border bg-background shadow-lg"
        >
          <div className="flex items-center justify-between border-b px-3 py-2">
            <span className="font-medium">{t('common:notifications.title')}</span>
            <Button
              variant="ghost"
              size="sm"
              disabled={unread === 0 || readAll.isPending}
              onClick={() => {
                readAll.mutate();
              }}
            >
              {t('common:notifications.markAllRead')}
            </Button>
          </div>
          <FormError error={inbox.error ?? readOne.error ?? readAll.error} />
          {inbox.data && inbox.data.items.length === 0 ? (
            <p className="px-3 py-4 text-sm text-muted-foreground">
              {t('common:notifications.empty')}
            </p>
          ) : (
            <ul className="max-h-96 overflow-y-auto">
              {inbox.data?.items.map((item) => (
                <li key={item.id} className="border-b last:border-b-0">
                  <button
                    type="button"
                    className={cn(
                      'grid w-full gap-0.5 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:-outline-offset-2',
                      item.readAt === null && 'bg-primary/5',
                    )}
                    onClick={() => {
                      if (item.readAt === null) readOne.mutate(item.id);
                      setOpen(false);
                      if (item.link) void navigate({ href: item.link });
                    }}
                  >
                    <span className={cn(item.readAt === null && 'font-medium')}>
                      {item.readAt === null ? (
                        <span className="sr-only">{t('common:notifications.unread')} </span>
                      ) : null}
                      {item.title}
                    </span>
                    {item.body ? (
                      <span className="line-clamp-2 text-muted-foreground">{item.body}</span>
                    ) : null}
                    <time className="text-xs text-muted-foreground" dateTime={item.createdAt}>
                      {new Date(item.createdAt).toLocaleString()}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
