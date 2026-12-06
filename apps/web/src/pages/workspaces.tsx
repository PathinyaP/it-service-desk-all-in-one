import { Outlet } from '@tanstack/react-router';
import { WorkspaceShell } from '@/components/workspace-shell';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';

// The three workspace layouts (docs/05-ui-ux.md §2). Navigation entries are added by the
// milestones that build each area; until then the rails show their structure only.

export function PortalLayout() {
  return (
    <WorkspaceShell workspace="portal">
      <div className="mx-auto w-full max-w-4xl">
        <Outlet />
      </div>
    </WorkspaceShell>
  );
}

export function AgentLayout() {
  return (
    <WorkspaceShell
      workspace="agent"
      sidebar={
        <nav aria-label={t('common:agent.views')}>
          <h2 className="px-2 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('common:agent.views')}
          </h2>
          <p className="px-2 text-muted-foreground">{t('common:agent.noViews')}</p>
        </nav>
      }
    >
      <Outlet />
    </WorkspaceShell>
  );
}

function adminSections(): string[] {
  return [
    t('common:admin.section.organisation'),
    t('common:admin.section.people'),
    t('common:admin.section.serviceDesk'),
    t('common:admin.section.channels'),
    t('common:admin.section.templates'),
    t('common:admin.section.knowledge'),
    t('common:admin.section.assets'),
    t('common:admin.section.security'),
    t('common:admin.section.languages'),
    t('common:admin.section.data'),
    t('common:admin.section.system'),
  ];
}

export function AdminLayout() {
  return (
    <WorkspaceShell
      workspace="admin"
      sidebar={
        <nav aria-label={t('common:admin.navigation')}>
          <ul className="grid gap-0.5">
            {adminSections().map((section) => (
              // Plain text until each admin page exists (no dead links).
              <li key={section} className="rounded-md px-2 py-1.5 text-muted-foreground">
                {section}
              </li>
            ))}
          </ul>
        </nav>
      }
    >
      <Outlet />
    </WorkspaceShell>
  );
}

function WelcomePage({ title }: { title: string }) {
  const session = useSession();
  return (
    <section className="space-y-2">
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="text-muted-foreground">
        {t('common:shell.welcome', { name: session.user.displayName })}
      </p>
      <p className="text-muted-foreground">{t('common:shell.comingSoon')}</p>
    </section>
  );
}

export function PortalHome() {
  return <WelcomePage title={t('common:shell.workspace.portal')} />;
}

export function AgentHome() {
  return <WelcomePage title={t('common:shell.workspace.agent')} />;
}

export function AdminHome() {
  return <WelcomePage title={t('common:shell.workspace.admin')} />;
}

/** Route-level failure (server down, unexpected answer): plain language and a way out, no stack. */
export function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <h1 className="text-2xl font-semibold">{t('common:shell.error.title')}</h1>
      <p className="text-muted-foreground">{t('common:shell.error.description')}</p>
      <button
        type="button"
        className="text-primary underline-offset-4 hover:underline"
        onClick={() => {
          reset();
          window.location.reload();
        }}
      >
        {t('common:shell.error.retry')}
      </button>
    </main>
  );
}

export function NotFoundPage() {
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <h1 className="text-2xl font-semibold">{t('common:shell.notFound.title')}</h1>
      <a href="/" className="text-primary underline-offset-4 hover:underline">
        {t('common:shell.notFound.back')}
      </a>
    </main>
  );
}
