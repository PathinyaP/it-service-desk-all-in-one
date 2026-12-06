import { healthResponseSchema } from '@itdesk/shared';
import { useQuery } from '@tanstack/react-query';
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
} from '@tanstack/react-router';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { apiGet } from '@/lib/api';
import { useApplyBranding, useBranding } from '@/lib/branding';
import { t } from '@/lib/i18n';

// Code-based routes (no generator step). The portal / agent / admin layouts, login and
// role-based landing replace these placeholders in the next M3 tasks.

function RootLayout() {
  const branding = useBranding();
  useApplyBranding(branding);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="flex items-center gap-3 border-b px-4 py-2">
        <span className="size-3 rounded-full bg-primary" aria-hidden="true" />
        <span className="font-semibold">{branding?.orgName ?? t('app.name')}</span>
        <nav aria-label={t('shell.workspaces')} className="ml-4 flex gap-1">
          {(['portal', 'agent', 'admin'] as const).map((workspace) => (
            <Button key={workspace} variant="ghost" size="sm" asChild>
              <Link to={`/${workspace}`} activeProps={{ 'aria-current': 'page' }}>
                {t(`shell.workspace.${workspace}`)}
              </Link>
            </Button>
          ))}
        </nav>
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </header>
      <main className="flex-1 p-6">
        <Outlet />
      </main>
      <ServerStatus />
    </div>
  );
}

function ServerStatus() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: ({ signal }) => apiGet('/health', healthResponseSchema, signal),
    retry: false,
  });
  return (
    <footer role="status" className="border-t px-4 py-2 text-sm text-muted-foreground">
      {health.isPending
        ? t('app.status.checking')
        : health.isSuccess
          ? t('app.status.ok', { version: health.data.version })
          : t('app.status.fail')}
    </footer>
  );
}

function WorkspacePlaceholder({ workspace }: { workspace: 'portal' | 'agent' | 'admin' }) {
  return (
    <section className="space-y-2">
      <h1 className="text-2xl font-semibold">{t(`shell.workspace.${workspace}`)}</h1>
      <p className="text-muted-foreground">{t('shell.comingSoon')}</p>
    </section>
  );
}

function NotFound() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold">{t('shell.notFound.title')}</h1>
      <Button asChild>
        <Link to="/portal">{t('shell.notFound.back')}</Link>
      </Button>
    </section>
  );
}

const rootRoute = createRootRoute({ component: RootLayout, notFoundComponent: NotFound });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: () => {
    // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router redirects are thrown
    throw redirect({ to: '/portal' });
  },
});

const workspaceRoutes = (['portal', 'agent', 'admin'] as const).map((workspace) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: `/${workspace}`,
    component: () => <WorkspacePlaceholder workspace={workspace} />,
  }),
);

const routeTree = rootRoute.addChildren([indexRoute, ...workspaceRoutes]);

export const router = createRouter({ routeTree, defaultPreload: 'intent' });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
