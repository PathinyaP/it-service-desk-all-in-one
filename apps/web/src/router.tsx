import type { SessionInfo } from '@itdesk/shared';
import type { QueryClient } from '@tanstack/react-query';
import {
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  redirect,
  useParams,
  useSearch,
} from '@tanstack/react-router';
import { z } from 'zod';
import { useApplyBranding, useBranding } from '@/lib/branding';
import { sessionQuery } from '@/lib/session';
import { SETUP_ORGANISATION_PATH, setupStatusQuery } from '@/lib/setup';
import { canUseWorkspace, landingFor, type Workspace } from '@/lib/workspaces';
import { VIEW_IDS } from '@/lib/workspace';
import { LoginPage, nextStepFor } from '@/pages/auth/login';
import { MfaPage } from '@/pages/auth/mfa';
import { MfaSetupPage } from '@/pages/auth/mfa-setup';
import { ForgotPasswordPage, ResetPasswordPage } from '@/pages/auth/password';
import { AutomationRulesPage, AutomationRunsPage } from '@/pages/admin/automation';
import { ApprovalChainsPage } from '@/pages/admin/approvals';
import {
  DeliveryLogPage,
  NotificationRulesPage,
  NotificationTemplatesPage,
} from '@/pages/admin/notifications';
import { BudgetSettingsPage, CostCategoriesPage, VendorsPage } from '@/pages/admin/budget';
import { CatalogItemPage, CatalogPage } from '@/pages/admin/catalog';
import { RolePage, RolesPage } from '@/pages/admin/roles';
import { DepartmentsPage, LocationsPage, TeamsPage } from '@/pages/admin/org';
import { CategoriesPage, StatusesPage, TicketSettingsPage } from '@/pages/admin/servicedesk';
import { CalendarsPage } from '@/pages/admin/sla';
import { SecurityPage } from '@/pages/admin/security';
import { SlaPoliciesPage } from '@/pages/admin/sla-policies';
import { TeamPage } from '@/pages/admin/team';
import { EditUserPage, NewUserPage } from '@/pages/admin/user-form';
import { UserImportPage } from '@/pages/admin/user-import';
import { UsersPage } from '@/pages/admin/users';
import { AccountPage, SystemImportPage, SystemPage, SystemsPage } from '@/pages/agent/access';
import { AccessReportsPage } from '@/pages/agent/access-reports';
import { BudgetPlanPage, BudgetPlansPage } from '@/pages/agent/budget';
import { ExpensesPage } from '@/pages/agent/expenses';
import { RecurringCostsPage } from '@/pages/agent/recurring-costs';
import { BudgetReportsPage } from '@/pages/agent/budget-reports';
import { DashboardPage } from '@/pages/agent/dashboard';
import { InboundMailPage } from '@/pages/agent/inbound-mail';
import { MailChannelsPage } from '@/pages/admin/mail';
import { LanguagesPage } from '@/pages/admin/languages';
import { TeamsWebhooksPage } from '@/pages/admin/teams';
import { AccessReviewPage, AccessReviewsPage } from '@/pages/agent/access-reviews';
import { MyAccessReviewsPage } from '@/pages/portal/access-reviews';
import { AssetImportPage, AssetPage, AssetsPage, AssetTypesPage } from '@/pages/agent/assets';
import { CannedPage } from '@/pages/agent/canned';
import { KbEditorPage, KbManagePage } from '@/pages/agent/kb';
import { TicketsPage } from '@/pages/agent/tickets';
import { CatalogBrowsePage, RequestItemPage } from '@/pages/portal/catalog';
import { ApprovalLinkPage, ApprovalPage, MyApprovalsPage } from '@/pages/portal/approvals';
import { MyAssetsPage } from '@/pages/portal/assets';
import { KbArticlePage, KbBrowsePage } from '@/pages/portal/kb';
import {
  MyTicketsPage,
  PortalHomePage,
  PortalTicketPage,
  ReportPage,
} from '@/pages/portal/tickets';
import { HelpPage } from '@/pages/help';
import { ProfilePage } from '@/pages/profile';
import { SetupAdminPage, SetupOrganisationPage } from '@/pages/setup';
import {
  AdminHome,
  AdminLayout,
  AgentLayout,
  ErrorPage,
  NotFoundPage,
  PortalLayout,
  ProfileLayout,
} from '@/pages/workspaces';

// Code-based routes (no generator step). Guards run in `beforeLoad` from the cached session;
// the API checks every call again — these only decide what the user sees.

interface RouterContext {
  queryClient: QueryClient;
}

/* eslint-disable @typescript-eslint/only-throw-error -- TanStack Router redirects are thrown */

function RootLayout() {
  useApplyBranding(useBranding());
  return <Outlet />;
}

const rootRoute = createRootRouteWithContext<RouterContext>()({
  component: RootLayout,
  notFoundComponent: NotFoundPage,
  errorComponent: ErrorPage,
});

const loadSession = (context: RouterContext): Promise<SessionInfo | null> =>
  context.queryClient.query(sessionQuery);

/** `?redirect=` of the sign-in pages (validated by each route; checked again by afterSignIn). */
function useRedirectSearch(): string | undefined {
  const search: { redirect?: string } = useSearch({ strict: false });
  return search.redirect;
}

/** First run (no user yet): every entry point goes to the setup wizard. */
async function setupRequired(context: RouterContext): Promise<boolean> {
  return (await context.queryClient.query(setupStatusQuery)).required;
}

const redirectSearch = z.object({ redirect: z.string().max(2000).optional() });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  beforeLoad: async ({ context }) => {
    if (await setupRequired(context)) throw redirect({ to: '/setup' });
    const session = await loadSession(context);
    throw redirect({ to: session ? nextStepFor(session, undefined) : '/login' });
  },
});

// --- sign-in pages ---

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  validateSearch: redirectSearch,
  beforeLoad: async ({ context, search }) => {
    if (await setupRequired(context)) throw redirect({ to: '/setup' });
    const session = await loadSession(context);
    if (session) throw redirect({ to: nextStepFor(session, search.redirect), search });
  },
  component: function Login() {
    return <LoginPage redirect={useRedirectSearch()} />;
  },
});

/** MFA pages only make sense in their session state; anything else goes to the right step. */
function requireStatus(status: SessionInfo['status']) {
  return async ({ context, search }: { context: RouterContext; search: { redirect?: string } }) => {
    const session = await loadSession(context);
    if (!session) throw redirect({ to: '/login', search });
    if (session.status !== status)
      throw redirect({ to: nextStepFor(session, search.redirect), search });
  };
}

const mfaRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login/mfa',
  validateSearch: redirectSearch,
  beforeLoad: requireStatus('mfa_required'),
  component: function Mfa() {
    return <MfaPage redirect={useRedirectSearch()} />;
  },
});

const mfaSetupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login/mfa-setup',
  validateSearch: redirectSearch,
  beforeLoad: requireStatus('mfa_setup_required'),
  component: function MfaSetup() {
    return <MfaSetupPage redirect={useRedirectSearch()} />;
  },
});

const forgotRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/forgot-password',
  component: ForgotPasswordPage,
});

// Path fixed by the reset email (`/reset-password#token=…`, identity service).
const resetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/reset-password',
  component: ResetPasswordPage,
});

// --- first-run setup wizard ---

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  beforeLoad: async ({ context }) => {
    if (!(await setupRequired(context))) throw redirect({ to: '/' });
  },
  component: SetupAdminPage,
});

// --- signed-in workspaces ---

const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'app',
  beforeLoad: async ({ context, location }) => {
    const session = await loadSession(context);
    const search = { redirect: location.href };
    if (!session) throw redirect({ to: '/login', search });
    if (session.status !== 'ok')
      throw redirect({ to: nextStepFor(session, location.href), search });
    return { session };
  },
  component: Outlet,
});

function workspaceRoute<W extends Workspace>(workspace: W, layout: () => React.JSX.Element) {
  return createRoute({
    getParentRoute: () => appRoute,
    path: `/${workspace}`,
    beforeLoad: ({ context }) => {
      // No access → the user's own landing page instead of an error.
      if (!canUseWorkspace(workspace, context.session.permissions)) {
        throw redirect({ to: landingFor(context.session.permissions) });
      }
    },
    component: layout,
  });
}

// Step 2 of the wizard: the first admin after MFA enrolment (any settings writer may reopen it).
const setupOrganisationRoute = createRoute({
  getParentRoute: () => appRoute,
  path: SETUP_ORGANISATION_PATH,
  beforeLoad: ({ context }) => {
    if (!context.session.permissions.includes('settings.write')) {
      throw redirect({ to: landingFor(context.session.permissions) });
    }
  },
  component: SetupOrganisationPage,
});

// Any signed-in user: own details, language, notifications, password and two-step sign-in.
const profileRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/profile',
  component: ProfileLayout,
});

// Any signed-in user: how-to topics for what their role can use.
const helpRoute = createRoute({
  getParentRoute: () => appRoute,
  path: '/help',
  component: ProfileLayout,
});

const portalRoute = workspaceRoute('portal', PortalLayout);
const agentRoute = workspaceRoute('agent', AgentLayout);
const adminRoute = workspaceRoute('admin', AdminLayout);

/** Admin pages: each needs its own permission on top of the admin workspace. */
function requirePermission(permission: string) {
  return ({ context }: { context: { session: SessionInfo } }) => {
    if (!context.session.permissions.includes(permission)) throw redirect({ to: '/admin' });
  };
}

function adminPage<TPath extends string>(
  path: TPath,
  permission: string,
  component: () => React.JSX.Element,
) {
  return createRoute({
    getParentRoute: () => adminRoute,
    path,
    beforeLoad: requirePermission(permission),
    component,
  });
}

/**
 * A path parameter of the current match. Read loosely: the typed `route.useParams()` makes the
 * route tree's type depend on itself (this file declares both), which TypeScript resolves as `any`.
 */
function useParam(
  name:
    | 'userId'
    | 'roleId'
    | 'teamId'
    | 'itemId'
    | 'articleId'
    | 'assetId'
    | 'systemId'
    | 'accountId'
    | 'approvalId'
    | 'reviewId'
    | 'planId'
    | 'token',
): string {
  const params: Readonly<Record<string, string | undefined>> = useParams({ strict: false });
  return params[name] ?? '';
}

function AdminUser(): React.JSX.Element {
  const id = useParam('userId');
  return <EditUserPage key={id} id={id} />;
}

function AdminRole(): React.JSX.Element {
  const id = useParam('roleId');
  return <RolePage key={id} id={id} />;
}

function AdminCatalogItem(): React.JSX.Element {
  const id = useParam('itemId');
  return <CatalogItemPage key={id} id={id} />;
}

function PortalCatalogItem(): React.JSX.Element {
  const id = useParam('itemId');
  return <RequestItemPage key={id} id={id} />;
}

function PortalApproval(): React.JSX.Element {
  const id = useParam('approvalId');
  return <ApprovalPage key={id} id={id} />;
}

function PortalApprovalLink(): React.JSX.Element {
  const token = useParam('token');
  return <ApprovalLinkPage key={token} token={token} />;
}

function PortalKbArticle(): React.JSX.Element {
  const id = useParam('articleId');
  return <KbArticlePage key={id} id={id} />;
}

function AgentKbArticle(): React.JSX.Element {
  const id = useParam('articleId');
  return <KbEditorPage key={id} id={id} />;
}

function AgentAsset(): React.JSX.Element {
  const id = useParam('assetId');
  return <AssetPage key={id} id={id} />;
}

function AgentSystem(): React.JSX.Element {
  const id = useParam('systemId');
  return <SystemPage key={id} id={id} />;
}

function AgentBudgetPlan(): React.JSX.Element {
  const id = useParam('planId');
  return <BudgetPlanPage key={id} id={id} />;
}

function AgentAccessReview(): React.JSX.Element {
  const id = useParam('reviewId');
  return <AccessReviewPage key={id} id={id} />;
}

function AgentSystemImport(): React.JSX.Element {
  const id = useParam('systemId');
  return <SystemImportPage key={id} id={id} />;
}

function AgentAccount(): React.JSX.Element {
  const id = useParam('accountId');
  return <AccountPage key={id} id={id} />;
}

function AdminTeam(): React.JSX.Element {
  const id = useParam('teamId');
  return <TeamPage key={id} id={id} />;
}

const agentTicketsSearch = z.object({
  view: z.enum(VIEW_IDS).catch('mine'),
  q: z.string().max(200).optional().catch(undefined),
  id: z.string().max(64).optional().catch(undefined),
});

const agentTicketsRoute = createRoute({
  getParentRoute: () => agentRoute,
  path: '/tickets',
  validateSearch: agentTicketsSearch,
  component: function AgentTickets() {
    return <TicketsPage search={agentTicketsSearch.parse(useSearch({ strict: false }))} />;
  },
});

const portalTicketsSearch = z.object({ filter: z.enum(['open', 'all']).catch('open') });

const portalTicketsRoute = createRoute({
  getParentRoute: () => portalRoute,
  path: '/tickets',
  validateSearch: portalTicketsSearch,
  component: function PortalTickets() {
    // Loose read (see useParam): the typed route hook would make the tree type itself any.
    const search = portalTicketsSearch.parse(useSearch({ strict: false }));
    return <MyTicketsPage filter={search.filter} />;
  },
});

function PortalTicket(): React.JSX.Element {
  const params: Readonly<Record<string, string | undefined>> = useParams({ strict: false });
  const id = params.ticketId ?? '';
  return <PortalTicketPage key={id} id={id} />;
}

const routeTree = rootRoute.addChildren([
  indexRoute,
  loginRoute,
  mfaRoute,
  mfaSetupRoute,
  forgotRoute,
  resetRoute,
  setupRoute,
  appRoute.addChildren([
    setupOrganisationRoute,
    profileRoute.addChildren([
      createRoute({ getParentRoute: () => profileRoute, path: '/', component: ProfilePage }),
    ]),
    helpRoute.addChildren([
      createRoute({ getParentRoute: () => helpRoute, path: '/', component: HelpPage }),
    ]),
    portalRoute.addChildren([
      createRoute({ getParentRoute: () => portalRoute, path: '/', component: PortalHomePage }),
      portalTicketsRoute,
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/tickets/$ticketId',
        component: PortalTicket,
      }),
      createRoute({ getParentRoute: () => portalRoute, path: '/new', component: ReportPage }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/catalog',
        component: CatalogBrowsePage,
      }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/catalog/$itemId',
        component: PortalCatalogItem,
      }),
      createRoute({ getParentRoute: () => portalRoute, path: '/kb', component: KbBrowsePage }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/kb/$articleId',
        component: PortalKbArticle,
      }),
      createRoute({ getParentRoute: () => portalRoute, path: '/assets', component: MyAssetsPage }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/approvals',
        component: MyApprovalsPage,
      }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/access-reviews',
        component: MyAccessReviewsPage,
      }),
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/approvals/$approvalId',
        component: PortalApproval,
      }),
      // Emailed approve/reject link (ADR-009): sign-in first, like any portal page.
      createRoute({
        getParentRoute: () => portalRoute,
        path: '/approve/$token',
        component: PortalApprovalLink,
      }),
    ]),
    agentRoute.addChildren([
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/',
        beforeLoad: () => {
          throw redirect({ to: '/agent/tickets', search: { view: 'mine' } });
        },
      }),
      agentTicketsRoute,
      createRoute({ getParentRoute: () => agentRoute, path: '/canned', component: CannedPage }),
      createRoute({ getParentRoute: () => agentRoute, path: '/kb', component: KbManagePage }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/kb/$articleId',
        component: AgentKbArticle,
      }),
      createRoute({ getParentRoute: () => agentRoute, path: '/assets', component: AssetsPage }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/assets/types',
        component: AssetTypesPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/assets/import',
        component: AssetImportPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/assets/$assetId',
        component: AgentAsset,
      }),
      createRoute({ getParentRoute: () => agentRoute, path: '/systems', component: SystemsPage }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/access-reports',
        component: AccessReportsPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/budget',
        component: BudgetPlansPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/expenses',
        component: ExpensesPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/recurring-costs',
        component: RecurringCostsPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/budget-reports',
        component: BudgetReportsPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/dashboard',
        component: DashboardPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/inbound-mail',
        component: InboundMailPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/budget/$planId',
        component: AgentBudgetPlan,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/access-reviews',
        component: AccessReviewsPage,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/access-reviews/$reviewId',
        component: AgentAccessReview,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/systems/$systemId',
        component: AgentSystem,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/systems/$systemId/import',
        component: AgentSystemImport,
      }),
      createRoute({
        getParentRoute: () => agentRoute,
        path: '/system-accounts/$accountId',
        component: AgentAccount,
      }),
    ]),
    adminRoute.addChildren([
      createRoute({ getParentRoute: () => adminRoute, path: '/', component: AdminHome }),
      adminPage('/users', 'user.manage', UsersPage),
      adminPage('/users/new', 'user.manage', NewUserPage),
      adminPage('/users/import', 'user.manage', UserImportPage),
      adminPage('/users/$userId', 'user.manage', AdminUser),
      adminPage('/roles', 'role.manage', RolesPage),
      adminPage('/roles/$roleId', 'role.manage', AdminRole),
      adminPage('/departments', 'org.manage', DepartmentsPage),
      adminPage('/locations', 'org.manage', LocationsPage),
      adminPage('/teams', 'org.manage', TeamsPage),
      adminPage('/teams/$teamId', 'org.manage', AdminTeam),
      adminPage('/statuses', 'settings.servicedesk.write', StatusesPage),
      adminPage('/categories', 'settings.servicedesk.write', CategoriesPage),
      adminPage('/ticket-settings', 'settings.servicedesk.write', TicketSettingsPage),
      adminPage('/catalog', 'settings.servicedesk.write', CatalogPage),
      adminPage('/catalog/$itemId', 'settings.servicedesk.write', AdminCatalogItem),
      adminPage('/approval-chains', 'settings.servicedesk.write', ApprovalChainsPage),
      adminPage('/business-hours', 'settings.sla.write', CalendarsPage),
      adminPage('/sla-policies', 'settings.sla.write', SlaPoliciesPage),
      adminPage('/cost-categories', 'budget.manage', CostCategoriesPage),
      adminPage('/vendors', 'expense.manage', VendorsPage),
      adminPage('/budget-settings', 'budget.manage', BudgetSettingsPage),
      adminPage('/notification-rules', 'settings.templates.write', NotificationRulesPage),
      adminPage('/notification-templates', 'settings.templates.write', NotificationTemplatesPage),
      adminPage('/notification-log', 'settings.read', DeliveryLogPage),
      adminPage('/mail-channels', 'settings.channels.write', MailChannelsPage),
      adminPage('/teams-webhooks', 'settings.channels.write', TeamsWebhooksPage),
      adminPage('/automation-rules', 'settings.automation.write', AutomationRulesPage),
      adminPage('/automation-log', 'settings.read', AutomationRunsPage),
      adminPage('/security', 'settings.security.write', SecurityPage),
      adminPage('/languages', 'settings.languages.write', LanguagesPage),
    ]),
  ]),
]);

export function createAppRouter(queryClient: QueryClient) {
  return createRouter({ routeTree, context: { queryClient }, defaultPreload: 'intent' });
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
