import type { Permission } from '@itdesk/shared';

/** The three workspaces of the app (docs/05-ui-ux.md §1). */
export type Workspace = 'portal' | 'agent' | 'admin';

// Roles are editable, so workspaces follow permissions, not role names. The API checks every
// call again; this only decides what the UI shows.
const AGENT_PERMISSIONS: readonly Permission[] = [
  'ticket.read.team',
  'ticket.read.all',
  'ticket.update.team',
  'ticket.update.all',
  'budget.read',
  'budget.manage',
  'budget.approve',
  'expense.read',
  'expense.manage',
];
const ADMIN_PERMISSIONS: readonly Permission[] = [
  'settings.read',
  'settings.write',
  'settings.security.write',
  'settings.servicedesk.write',
  'settings.channels.write',
  'user.manage',
  'role.manage',
  'org.manage',
  'budget.manage',
  'expense.manage',
];

export function canUseWorkspace(workspace: Workspace, permissions: readonly string[]): boolean {
  switch (workspace) {
    case 'portal':
      return true; // every signed-in user may raise and follow their own tickets
    case 'agent':
      return AGENT_PERMISSIONS.some((p) => permissions.includes(p));
    case 'admin':
      return ADMIN_PERMISSIONS.some((p) => permissions.includes(p));
  }
}

export function workspacesFor(permissions: readonly string[]): Workspace[] {
  return (['portal', 'agent', 'admin'] as const).filter((w) => canUseWorkspace(w, permissions));
}

/** Landing page after sign-in: the agent workspace for IT staff, else admin, else the portal. */
export function landingFor(permissions: readonly string[]): `/${Workspace}` {
  if (canUseWorkspace('agent', permissions)) return '/agent';
  if (canUseWorkspace('admin', permissions)) return '/admin';
  return '/portal';
}

/**
 * Where to go after sign-in: the page the user asked for (same-site paths only, so a crafted
 * `?redirect=` cannot send them to another site), else their landing page.
 */
export function afterSignIn(redirect: string | undefined, permissions: readonly string[]): string {
  if (redirect?.startsWith('/') && !redirect.startsWith('//') && !redirect.startsWith('/\\')) {
    return redirect;
  }
  return landingFor(permissions);
}
