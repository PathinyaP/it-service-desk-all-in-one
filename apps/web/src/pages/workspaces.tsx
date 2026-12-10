import { Link, Outlet } from '@tanstack/react-router';
import { WorkspaceShell } from '@/components/workspace-shell';
import { t } from '@/lib/i18n';
import { useSession } from '@/lib/session';
import { landingFor, type Workspace } from '@/lib/workspaces';
import { VIEW_IDS, viewLabel } from '@/lib/workspace';

// The three workspace layouts (docs/05-ui-ux.md §2). Navigation entries are added by the
// milestones that build each area; until then the rails show their structure only.

export function PortalLayout(): React.JSX.Element {
  const permissions = useSession().permissions;
  const assets = ['asset.read.own', 'asset.read.all'].some((p) => permissions.includes(p));
  const reviews = permissions.includes('audit.review.decide');
  return (
    <WorkspaceShell workspace="portal">
      <div className="mx-auto grid w-full max-w-4xl gap-4">
        <nav aria-label={t('common:portal.navigation')} className="flex flex-wrap gap-1 text-sm">
          <Link
            to="/portal"
            activeOptions={{ exact: true }}
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:portal.home')}
          </Link>
          <Link
            to="/portal/tickets"
            search={{ filter: 'open' }}
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeOptions={{ includeSearch: false }}
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:portal.myTickets')}
          </Link>
          <Link
            to="/portal/new"
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:portal.report')}
          </Link>
          <Link
            to="/portal/catalog"
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:portal.request')}
          </Link>
          <Link
            to="/portal/kb"
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:kb.title')}
          </Link>
          <Link
            to="/portal/approvals"
            className="rounded-md px-3 py-1.5 hover:bg-accent"
            activeProps={{ className: 'bg-accent font-medium' }}
          >
            {t('common:approval.mine')}
          </Link>
          {assets && (
            <Link
              to="/portal/assets"
              className="rounded-md px-3 py-1.5 hover:bg-accent"
              activeProps={{ className: 'bg-accent font-medium' }}
            >
              {t('common:asset.mine')}
            </Link>
          )}
          {reviews && (
            <Link
              to="/portal/access-reviews"
              className="rounded-md px-3 py-1.5 hover:bg-accent"
              activeProps={{ className: 'bg-accent font-medium' }}
            >
              {t('common:review.mine')}
            </Link>
          )}
        </nav>
        <Outlet />
      </div>
    </WorkspaceShell>
  );
}

export function AgentLayout(): React.JSX.Element {
  const permissions = useSession().permissions;
  const kb = ['kb.write', 'kb.publish', 'kb.read.internal'].some((p) => permissions.includes(p));
  const assets = permissions.includes('asset.read.all');
  const systems = permissions.includes('audit.system.read');
  const accessReports = permissions.includes('audit.reports.read');
  const accessReviews = ['audit.review.manage', 'audit.reports.read'].some((p) =>
    permissions.includes(p),
  );
  const budget = ['budget.read', 'budget.manage', 'budget.approve'].some((p) =>
    permissions.includes(p),
  );
  const expenses = ['expense.read', 'expense.manage'].some((p) => permissions.includes(p));
  const inboundMail = permissions.includes('ticket.update.all');
  const reports = ['report.read.team', 'report.read.all'].some((p) => permissions.includes(p));
  return (
    <WorkspaceShell
      workspace="agent"
      sidebar={
        <nav aria-label={t('common:agent.views')}>
          <h2 className="px-2 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('common:agent.views')}
          </h2>
          <ul className="grid gap-0.5">
            {VIEW_IDS.map((view) => (
              <li key={view}>
                <Link
                  to="/agent/tickets"
                  search={{ view }}
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {viewLabel(view)}
                </Link>
              </li>
            ))}
          </ul>
          <h2 className="px-2 pt-4 pb-2 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            {t('common:agent.tools')}
          </h2>
          <ul className="grid gap-0.5">
            {reports && (
              <li>
                <Link
                  to="/agent/dashboard"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:dashboard.title')}
                </Link>
              </li>
            )}
            <li>
              <Link
                to="/agent/canned"
                className="block rounded-md px-2 py-1.5 hover:bg-accent"
                activeProps={{ className: 'bg-accent font-medium' }}
              >
                {t('common:canned.title')}
              </Link>
            </li>
            {kb && (
              <li>
                <Link
                  to="/agent/kb"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:kb.title')}
                </Link>
              </li>
            )}
            {assets && (
              <li>
                <Link
                  to="/agent/assets"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:asset.title')}
                </Link>
              </li>
            )}
            {systems && (
              <li>
                <Link
                  to="/agent/systems"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:access.title')}
                </Link>
              </li>
            )}
            {accessReports && (
              <li>
                <Link
                  to="/agent/access-reports"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:access.report.title')}
                </Link>
              </li>
            )}
            {accessReviews && (
              <li>
                <Link
                  to="/agent/access-reviews"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:review.title')}
                </Link>
              </li>
            )}
            {budget && (
              <li>
                <Link
                  to="/agent/budget"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:budget.title')}
                </Link>
              </li>
            )}
            {expenses && (
              <li>
                <Link
                  to="/agent/expenses"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:expense.title')}
                </Link>
              </li>
            )}
            {expenses && (
              <li>
                <Link
                  to="/agent/recurring-costs"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:recurring.title')}
                </Link>
              </li>
            )}
            {(budget || expenses) && (
              <li>
                <Link
                  to="/agent/budget-reports"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:budgetReport.title')}
                </Link>
              </li>
            )}
            {inboundMail && (
              <li>
                <Link
                  to="/agent/inbound-mail"
                  className="block rounded-md px-2 py-1.5 hover:bg-accent"
                  activeProps={{ className: 'bg-accent font-medium' }}
                >
                  {t('common:inboundMail.title')}
                </Link>
              </li>
            )}
          </ul>
        </nav>
      }
    >
      <Outlet />
    </WorkspaceShell>
  );
}

type AdminLink = { to: AdminPath; label: () => string; permission: string };
type AdminPath =
  | '/admin/departments'
  | '/admin/locations'
  | '/admin/teams'
  | '/admin/users'
  | '/admin/roles'
  | '/admin/statuses'
  | '/admin/categories'
  | '/admin/ticket-settings'
  | '/admin/catalog'
  | '/admin/approval-chains'
  | '/admin/business-hours'
  | '/admin/sla-policies'
  | '/admin/cost-categories'
  | '/admin/vendors'
  | '/admin/budget-settings'
  | '/admin/notification-rules'
  | '/admin/notification-templates'
  | '/admin/notification-log'
  | '/admin/mail-channels'
  | '/admin/teams-webhooks'
  | '/admin/automation-rules'
  | '/admin/automation-log'
  | '/admin/security'
  | '/admin/languages';

const SD = 'settings.servicedesk.write';

/** Sections in the order of docs/05-ui-ux.md; links appear as each admin page is built. */
const ADMIN_SECTIONS: { label: () => string; links: AdminLink[] }[] = [
  {
    label: () => t('common:admin.section.organisation'),
    links: [
      {
        to: '/admin/departments',
        label: () => t('admin:nav.departments'),
        permission: 'org.manage',
      },
      { to: '/admin/locations', label: () => t('admin:nav.locations'), permission: 'org.manage' },
      { to: '/admin/teams', label: () => t('admin:nav.teams'), permission: 'org.manage' },
    ],
  },
  {
    label: () => t('common:admin.section.people'),
    links: [
      { to: '/admin/users', label: () => t('admin:nav.users'), permission: 'user.manage' },
      { to: '/admin/roles', label: () => t('admin:nav.roles'), permission: 'role.manage' },
    ],
  },
  {
    label: () => t('common:admin.section.serviceDesk'),
    links: [
      { to: '/admin/statuses', label: () => t('admin:nav.statuses'), permission: SD },
      { to: '/admin/categories', label: () => t('admin:nav.categories'), permission: SD },
      {
        to: '/admin/ticket-settings',
        label: () => t('admin:nav.ticketSettings'),
        permission: SD,
      },
      { to: '/admin/catalog', label: () => t('admin:nav.catalog'), permission: SD },
      { to: '/admin/approval-chains', label: () => t('admin:nav.approvalChains'), permission: SD },
      {
        to: '/admin/business-hours',
        label: () => t('admin:nav.calendars'),
        permission: 'settings.sla.write',
      },
      {
        to: '/admin/sla-policies',
        label: () => t('admin:nav.slaPolicies'),
        permission: 'settings.sla.write',
      },
      {
        to: '/admin/automation-rules',
        label: () => t('admin:nav.automationRules'),
        permission: 'settings.automation.write',
      },
      {
        to: '/admin/automation-log',
        label: () => t('admin:nav.automationRuns'),
        permission: 'settings.read',
      },
    ],
  },
  {
    label: () => t('common:admin.section.channels'),
    links: [
      {
        to: '/admin/mail-channels',
        label: () => t('admin:nav.mailChannels'),
        permission: 'settings.channels.write',
      },
      {
        to: '/admin/teams-webhooks',
        label: () => t('admin:nav.teamsWebhooks'),
        permission: 'settings.channels.write',
      },
      {
        to: '/admin/notification-log',
        label: () => t('admin:nav.notificationLog'),
        permission: 'settings.read',
      },
    ],
  },
  {
    label: () => t('common:admin.section.templates'),
    links: [
      {
        to: '/admin/notification-rules',
        label: () => t('admin:nav.notificationRules'),
        permission: 'settings.templates.write',
      },
      {
        to: '/admin/notification-templates',
        label: () => t('admin:nav.notificationTemplates'),
        permission: 'settings.templates.write',
      },
    ],
  },
  { label: () => t('common:admin.section.knowledge'), links: [] },
  { label: () => t('common:admin.section.assets'), links: [] },
  {
    label: () => t('common:admin.section.budget'),
    links: [
      {
        to: '/admin/cost-categories',
        label: () => t('admin:nav.costCategories'),
        permission: 'budget.manage',
      },
      { to: '/admin/vendors', label: () => t('admin:nav.vendors'), permission: 'expense.manage' },
      {
        to: '/admin/budget-settings',
        label: () => t('admin:nav.budgetSettings'),
        permission: 'budget.manage',
      },
    ],
  },
  {
    label: () => t('common:admin.section.security'),
    links: [
      {
        to: '/admin/security',
        label: () => t('admin:nav.security'),
        permission: 'settings.security.write',
      },
    ],
  },
  {
    label: () => t('common:admin.section.languages'),
    links: [
      {
        to: '/admin/languages',
        label: () => t('admin:nav.languages'),
        permission: 'settings.languages.write',
      },
    ],
  },
  { label: () => t('common:admin.section.data'), links: [] },
  { label: () => t('common:admin.section.system'), links: [] },
];

export function AdminLayout(): React.JSX.Element {
  const session = useSession();
  const held = new Set(session.permissions);
  return (
    <WorkspaceShell
      workspace="admin"
      sidebar={
        <nav aria-label={t('common:admin.navigation')}>
          <ul className="grid gap-2">
            {ADMIN_SECTIONS.map((section) => {
              const links = section.links.filter((link) => held.has(link.permission));
              return (
                <li key={section.label()}>
                  {/* Plain text until the section has a page this user may open (no dead links). */}
                  <span
                    className={
                      links.length > 0
                        ? 'block px-2 pb-1 text-xs font-semibold tracking-wide text-muted-foreground uppercase'
                        : 'block rounded-md px-2 py-1.5 text-muted-foreground'
                    }
                  >
                    {section.label()}
                  </span>
                  {links.length > 0 ? (
                    <ul className="grid gap-0.5">
                      {links.map((link) => (
                        <li key={link.to}>
                          <Link
                            to={link.to}
                            className="block rounded-md px-2 py-1.5 hover:bg-muted"
                            activeProps={{
                              className: 'bg-muted font-medium',
                              'aria-current': 'page',
                            }}
                          >
                            {link.label()}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </nav>
      }
    >
      <Outlet />
    </WorkspaceShell>
  );
}

/** `/profile` inside the user's own landing workspace (portal for requesters, else agent/admin). */
export function ProfileLayout(): React.JSX.Element {
  const session = useSession();
  const workspace = landingFor(session.permissions).slice(1) as Workspace;
  return (
    <WorkspaceShell workspace={workspace}>
      <Outlet />
    </WorkspaceShell>
  );
}

export function AdminHome(): React.JSX.Element {
  const session = useSession();
  return (
    <section className="space-y-2">
      <h1 className="text-2xl font-semibold">{t('common:shell.workspace.admin')}</h1>
      <p className="text-muted-foreground">
        {t('common:shell.welcome', { name: session.user.displayName })}
      </p>
      <p className="text-muted-foreground">{t('admin:home.description')}</p>
    </section>
  );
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

export function NotFoundPage(): React.JSX.Element {
  return (
    <main className="mx-auto max-w-md space-y-4 p-6">
      <h1 className="text-2xl font-semibold">{t('common:shell.notFound.title')}</h1>
      <a href="/" className="text-primary underline-offset-4 hover:underline">
        {t('common:shell.notFound.back')}
      </a>
    </main>
  );
}
