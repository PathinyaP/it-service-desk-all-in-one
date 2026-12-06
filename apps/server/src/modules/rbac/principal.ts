import {
  isPermission,
  scopeAllows,
  scopeFor,
  type Permission,
  type RowOwnership,
  type Scope,
  type ScopedFamily,
} from '@itdesk/shared';
import { NotFoundError } from '../../core/errors.ts';
import type { RbacRepository } from './repo.ts';

/** What a signed-in user may do. Loaded once per request (see `principalOf` in guard.ts). */
export class Principal {
  readonly userId: string;
  readonly permissions: ReadonlySet<Permission>;
  readonly teamIds: readonly string[];

  constructor(userId: string, permissions: Iterable<string>, teamIds: readonly string[]) {
    this.userId = userId;
    // Unknown keys (left in the DB after a permission was removed from code) grant nothing.
    this.permissions = new Set([...permissions].filter(isPermission));
    this.teamIds = teamIds;
  }

  has(permission: Permission): boolean {
    return this.permissions.has(permission);
  }

  hasAny(permissions: readonly Permission[]): boolean {
    return permissions.some((permission) => this.permissions.has(permission));
  }

  /** Widest scope held for a family, e.g. `scope('ticket.read')` → 'all' | 'team' | 'own' | null. */
  scope(family: ScopedFamily): Scope | null {
    return scopeFor(this.permissions, family);
  }

  canReach(family: ScopedFamily, row: RowOwnership): boolean {
    return scopeAllows(this.scope(family), { userId: this.userId, teamIds: this.teamIds }, row);
  }

  /**
   * Service-layer row check (IDOR protection). Answers 404, not 403, so ids of rows the user may
   * not see do not reveal that they exist.
   */
  assertCanReach(family: ScopedFamily, row: RowOwnership): void {
    if (!this.canReach(family, row)) throw new NotFoundError();
  }
}

export async function loadPrincipal(repo: RbacRepository, userId: string): Promise<Principal> {
  const [permissions, teamIds] = await Promise.all([
    repo.permissionsForUser(userId),
    repo.teamIdsForUser(userId),
  ]);
  return new Principal(userId, permissions, teamIds);
}
