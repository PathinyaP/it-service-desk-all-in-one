import { useNavigate, useRouter, Link } from '@tanstack/react-router';
import { CircleHelp, LogOut, Search } from 'lucide-react';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { CommandPalette, useCommandPaletteShortcut } from '@/components/command-palette';
import { LanguageSwitcher } from '@/components/language-switcher';
import { NotificationBell } from '@/components/notification-bell';
import { ReauthDialog } from '@/components/reauth-dialog';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { useBranding } from '@/lib/branding';
import type { Command } from '@/lib/commands';
import { t } from '@/lib/i18n';
import { useLogout, useSession } from '@/lib/session';
import { nextThemePreference } from '@/lib/theme';
import { useTheme } from '@/lib/theme-provider';
import { cn } from '@/lib/utils';
import { workspacesFor, type Workspace } from '@/lib/workspaces';

/** Translated at render time (the language can change while the app runs). */
export function workspaceLabel(workspace: Workspace): string {
  switch (workspace) {
    case 'portal':
      return t('common:shell.workspace.portal');
    case 'agent':
      return t('common:shell.workspace.agent');
    case 'admin':
      return t('common:shell.workspace.admin');
  }
}

/**
 * Shared frame of the three workspaces: header with organisation name, workspace switch,
 * command palette (agent/admin), language, theme and user menu. `sidebar` is the left rail.
 */
export function WorkspaceShell({
  workspace,
  sidebar,
  children,
}: {
  workspace: Workspace;
  sidebar?: ReactNode;
  children: ReactNode;
}) {
  const session = useSession();
  const branding = useBranding();
  const workspaces = workspacesFor(session.permissions);
  const withPalette = workspace !== 'portal';
  const [paletteOpen, setPaletteOpen] = useState(false);
  const togglePalette = useCallback((update: (open: boolean) => boolean) => {
    setPaletteOpen(update);
  }, []);
  useCommandPaletteShortcut(withPalette ? togglePalette : noToggle);
  const commands = useShellCommands(workspaces);

  return (
    <div
      className={cn(
        'flex min-h-dvh flex-col',
        // docs/05 §5: base font 14 px for agents and admins, 16 px in the portal.
        workspace === 'portal' ? 'text-base' : 'text-sm',
      )}
    >
      <ReauthDialog />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2"
      >
        {t('common:shell.skipToContent')}
      </a>
      <header className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <Link to="/" className="flex items-center gap-2 font-semibold">
          <span className="size-3 rounded-full bg-primary" aria-hidden="true" />
          {branding?.orgName ?? t('common:app.name')}
        </Link>
        {workspaces.length > 1 ? (
          <nav aria-label={t('common:shell.workspaces')} className="ml-2 flex gap-1">
            {workspaces.map((w) => (
              <Button key={w} variant="ghost" size="sm" asChild>
                <Link to={`/${w}`} activeProps={{ 'aria-current': 'page', className: 'bg-accent' }}>
                  {workspaceLabel(w)}
                </Link>
              </Button>
            ))}
          </nav>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          {withPalette ? (
            <Button
              variant="outline"
              size="sm"
              className="text-muted-foreground"
              onClick={() => {
                setPaletteOpen(true);
              }}
            >
              <Search aria-hidden="true" />
              <span className="hidden sm:inline">{t('common:palette.open')}</span>
              <kbd className="hidden rounded border px-1 text-xs sm:inline">Ctrl K</kbd>
            </Button>
          ) : null}
          <NotificationBell />
          <LanguageSwitcher />
          <ThemeToggle />
          <Button variant="ghost" size="icon" asChild>
            <Link
              to="/help"
              aria-label={t('common:help.open')}
              title={t('common:help.open')}
              activeProps={{ 'aria-current': 'page' }}
            >
              <CircleHelp aria-hidden="true" />
            </Link>
          </Button>
          <UserMenu />
        </div>
      </header>
      <div className="flex flex-1">
        {sidebar ? (
          <aside className="hidden w-56 shrink-0 border-r p-3 md:block">{sidebar}</aside>
        ) : null}
        <main id="main" className="min-w-0 flex-1 p-6">
          {children}
        </main>
      </div>
      {withPalette ? (
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} commands={commands} />
      ) : null}
    </div>
  );
}

function noToggle(): void {
  // The portal has no palette.
}

function useShellCommands(workspaces: readonly Workspace[]): Command[] {
  const navigate = useNavigate();
  const { preference, setPreference } = useTheme();
  return useMemo(
    () => [
      ...workspaces.map((w) => ({
        id: `go.${w}`,
        label: workspaceLabel(w),
        group: t('common:palette.group.goTo'),
        run: () => {
          void navigate({ to: `/${w}` });
        },
      })),
      {
        id: 'theme.next',
        label: t('common:palette.command.toggleTheme'),
        group: t('common:palette.group.preferences'),
        keywords: [t('common:theme.light'), t('common:theme.dark')],
        run: () => {
          setPreference(nextThemePreference(preference));
        },
      },
    ],
    [workspaces, navigate, preference, setPreference],
  );
}

function UserMenu() {
  const session = useSession();
  const logout = useLogout();
  const router = useRouter();
  return (
    <div className="flex items-center gap-1">
      <Link
        to="/profile"
        className="max-w-28 truncate rounded-md px-2 py-1 text-sm hover:bg-muted sm:max-w-40"
        title={t('common:profile.open')}
        activeProps={{ 'aria-current': 'page' }}
      >
        {session.user.displayName}
      </Link>
      <Button
        variant="ghost"
        size="icon"
        aria-label={t('common:auth.signOut')}
        title={t('common:auth.signOut')}
        disabled={logout.isPending}
        onClick={() => {
          logout.mutate(undefined, {
            onSettled: () => {
              void router.navigate({ to: '/login', search: {} });
            },
          });
        }}
      >
        <LogOut aria-hidden="true" />
      </Button>
    </div>
  );
}
