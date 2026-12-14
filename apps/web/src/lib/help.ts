import { t } from './i18n.ts';
import { canUseWorkspace, type Workspace } from './workspaces.ts';

/** One how-to on the Help page; `anyOf` = shown only with one of these permissions. */
export interface HelpTopic {
  id: string;
  title: () => string;
  body: () => string;
  to?: HelpPath;
  anyOf?: readonly string[];
}

/** Pages Help links to; typecheck fails if one stops being a route. */
type HelpPath =
  | '/portal/new'
  | '/portal/catalog'
  | '/portal/tickets'
  | '/portal/kb'
  | '/portal/approvals'
  | '/portal/assets'
  | '/portal/access-reviews'
  | '/profile'
  | '/agent/tickets'
  | '/agent/canned'
  | '/agent/dashboard'
  | '/agent/kb'
  | '/agent/assets'
  | '/agent/systems'
  | '/agent/access-reviews'
  | '/agent/budget'
  | '/agent/expenses'
  | '/agent/inbound-mail'
  | '/admin/users'
  | '/admin/departments'
  | '/admin/categories'
  | '/admin/catalog'
  | '/admin/sla-policies'
  | '/admin/automation-rules'
  | '/admin/mail-channels'
  | '/admin/notification-rules'
  | '/admin/budget-settings'
  | '/admin/security'
  | '/admin/languages';

export interface HelpSection {
  workspace: Workspace;
  title: () => string;
  topics: HelpTopic[];
}

// Permissions mirror the navigation in pages/workspaces.tsx, so Help never points at a page the
// user cannot open.
const SECTIONS: readonly HelpSection[] = [
  {
    workspace: 'portal',
    title: () => t('common:help.portal.title'),
    topics: [
      {
        id: 'report',
        title: () => t('common:help.portal.report.title'),
        body: () => t('common:help.portal.report.body'),
        to: '/portal/new',
      },
      {
        id: 'request',
        title: () => t('common:help.portal.request.title'),
        body: () => t('common:help.portal.request.body'),
        to: '/portal/catalog',
      },
      {
        id: 'tickets',
        title: () => t('common:help.portal.tickets.title'),
        body: () => t('common:help.portal.tickets.body'),
        to: '/portal/tickets',
      },
      {
        id: 'kb',
        title: () => t('common:help.portal.kb.title'),
        body: () => t('common:help.portal.kb.body'),
        to: '/portal/kb',
      },
      {
        id: 'approvals',
        title: () => t('common:help.portal.approvals.title'),
        body: () => t('common:help.portal.approvals.body'),
        to: '/portal/approvals',
      },
      {
        id: 'assets',
        title: () => t('common:help.portal.assets.title'),
        body: () => t('common:help.portal.assets.body'),
        to: '/portal/assets',
        anyOf: ['asset.read.own', 'asset.read.all'],
      },
      {
        id: 'accessReviews',
        title: () => t('common:help.portal.accessReviews.title'),
        body: () => t('common:help.portal.accessReviews.body'),
        to: '/portal/access-reviews',
        anyOf: ['audit.review.decide'],
      },
      {
        id: 'profile',
        title: () => t('common:help.portal.profile.title'),
        body: () => t('common:help.portal.profile.body'),
        to: '/profile',
      },
    ],
  },
  {
    workspace: 'agent',
    title: () => t('common:help.agent.title'),
    topics: [
      {
        id: 'tickets',
        title: () => t('common:help.agent.tickets.title'),
        body: () => t('common:help.agent.tickets.body'),
        to: '/agent/tickets',
      },
      {
        id: 'working',
        title: () => t('common:help.agent.working.title'),
        body: () => t('common:help.agent.working.body'),
      },
      {
        id: 'sla',
        title: () => t('common:help.agent.sla.title'),
        body: () => t('common:help.agent.sla.body'),
      },
      {
        id: 'canned',
        title: () => t('common:help.agent.canned.title'),
        body: () => t('common:help.agent.canned.body'),
        to: '/agent/canned',
      },
      {
        id: 'palette',
        title: () => t('common:help.agent.palette.title'),
        body: () => t('common:help.agent.palette.body'),
      },
      {
        id: 'dashboard',
        title: () => t('common:help.agent.dashboard.title'),
        body: () => t('common:help.agent.dashboard.body'),
        to: '/agent/dashboard',
        anyOf: ['report.read.team', 'report.read.all'],
      },
      {
        id: 'kb',
        title: () => t('common:help.agent.kb.title'),
        body: () => t('common:help.agent.kb.body'),
        to: '/agent/kb',
        anyOf: ['kb.write', 'kb.publish', 'kb.read.internal'],
      },
      {
        id: 'assets',
        title: () => t('common:help.agent.assets.title'),
        body: () => t('common:help.agent.assets.body'),
        to: '/agent/assets',
        anyOf: ['asset.read.all'],
      },
      {
        id: 'access',
        title: () => t('common:help.agent.access.title'),
        body: () => t('common:help.agent.access.body'),
        to: '/agent/systems',
        anyOf: ['audit.system.read'],
      },
      {
        id: 'accessReviews',
        title: () => t('common:help.agent.accessReviews.title'),
        body: () => t('common:help.agent.accessReviews.body'),
        to: '/agent/access-reviews',
        anyOf: ['audit.review.manage', 'audit.reports.read'],
      },
      {
        id: 'budget',
        title: () => t('common:help.agent.budget.title'),
        body: () => t('common:help.agent.budget.body'),
        to: '/agent/budget',
        anyOf: ['budget.read', 'budget.manage', 'budget.approve'],
      },
      {
        id: 'expenses',
        title: () => t('common:help.agent.expenses.title'),
        body: () => t('common:help.agent.expenses.body'),
        to: '/agent/expenses',
        anyOf: ['expense.read', 'expense.manage'],
      },
      {
        id: 'inboundMail',
        title: () => t('common:help.agent.inboundMail.title'),
        body: () => t('common:help.agent.inboundMail.body'),
        to: '/agent/inbound-mail',
        anyOf: ['ticket.update.all'],
      },
    ],
  },
  {
    workspace: 'admin',
    title: () => t('common:help.admin.title'),
    topics: [
      {
        id: 'people',
        title: () => t('common:help.admin.people.title'),
        body: () => t('common:help.admin.people.body'),
        to: '/admin/users',
        anyOf: ['user.manage'],
      },
      {
        id: 'org',
        title: () => t('common:help.admin.org.title'),
        body: () => t('common:help.admin.org.body'),
        to: '/admin/departments',
        anyOf: ['org.manage'],
      },
      {
        id: 'serviceDesk',
        title: () => t('common:help.admin.serviceDesk.title'),
        body: () => t('common:help.admin.serviceDesk.body'),
        to: '/admin/categories',
        anyOf: ['settings.servicedesk.write'],
      },
      {
        id: 'catalog',
        title: () => t('common:help.admin.catalog.title'),
        body: () => t('common:help.admin.catalog.body'),
        to: '/admin/catalog',
        anyOf: ['settings.servicedesk.write'],
      },
      {
        id: 'sla',
        title: () => t('common:help.admin.sla.title'),
        body: () => t('common:help.admin.sla.body'),
        to: '/admin/sla-policies',
        anyOf: ['settings.sla.write'],
      },
      {
        id: 'automation',
        title: () => t('common:help.admin.automation.title'),
        body: () => t('common:help.admin.automation.body'),
        to: '/admin/automation-rules',
        anyOf: ['settings.automation.write'],
      },
      {
        id: 'channels',
        title: () => t('common:help.admin.channels.title'),
        body: () => t('common:help.admin.channels.body'),
        to: '/admin/mail-channels',
        anyOf: ['settings.channels.write'],
      },
      {
        id: 'notifications',
        title: () => t('common:help.admin.notifications.title'),
        body: () => t('common:help.admin.notifications.body'),
        to: '/admin/notification-rules',
        anyOf: ['settings.templates.write'],
      },
      {
        id: 'budget',
        title: () => t('common:help.admin.budget.title'),
        body: () => t('common:help.admin.budget.body'),
        to: '/admin/budget-settings',
        anyOf: ['budget.manage'],
      },
      {
        id: 'security',
        title: () => t('common:help.admin.security.title'),
        body: () => t('common:help.admin.security.body'),
        to: '/admin/security',
        anyOf: ['settings.security.write'],
      },
      {
        id: 'languages',
        title: () => t('common:help.admin.languages.title'),
        body: () => t('common:help.admin.languages.body'),
        to: '/admin/languages',
        anyOf: ['settings.languages.write'],
      },
    ],
  },
];

/** Help sections and topics this user can use; workspaces without a topic are left out. */
export function helpFor(permissions: readonly string[]): HelpSection[] {
  return SECTIONS.filter((section) => canUseWorkspace(section.workspace, permissions))
    .map((section) => ({
      ...section,
      topics: section.topics.filter(
        (topic) => !topic.anyOf || topic.anyOf.some((p) => permissions.includes(p)),
      ),
    }))
    .filter((section) => section.topics.length > 0);
}
