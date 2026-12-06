import { newId } from '@itdesk/db';
import {
  roleKeyFromName,
  type Role,
  type roleCreateSchema,
  type roleUpdateSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { ConflictError, ForbiddenError, NotFoundError } from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { Principal } from './principal.ts';
import type { RoleRepository, RoleRow } from './repo.ts';

/** The role that always holds every permission (the seed keeps it so). */
export const ADMIN_ROLE_KEY = 'admin';

/**
 * No privilege escalation: a caller may only grant or take away permissions they hold
 * themselves (403 `role_escalation`). Applies to role edits and to giving users roles.
 */
export function assertCanGrant(principal: Principal, permissions: Iterable<string>): void {
  for (const permission of permissions) {
    if (!(principal.permissions as ReadonlySet<string>).has(permission)) {
      throw new ForbiddenError(
        'role_escalation',
        'You can only grant permissions that you hold yourself',
      );
    }
  }
}

function toRole(row: RoleRow): Role {
  return { ...row, isLocked: row.key === ADMIN_ROLE_KEY };
}

/** Roles & permissions matrix (FR-ADM-3). Every change is audited. */
export class RoleService {
  private readonly repo: RoleRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: RoleRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  async list(): Promise<Role[]> {
    return (await this.repo.list()).map(toRole);
  }

  async get(id: string): Promise<Role> {
    const row = await this.repo.find(id);
    if (!row) throw new NotFoundError();
    return toRole(row);
  }

  async create(
    input: z.infer<typeof roleCreateSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<Role> {
    const permissions = [...new Set(input.permissions)].sort();
    assertCanGrant(principal, permissions);
    let key = roleKeyFromName(input.name, newId().slice(-6));
    while (await this.repo.keyTaken(key)) key = roleKeyFromName(input.name, newId().slice(-6));
    const id = await this.repo.create({
      key,
      name: input.name,
      description: input.description,
      permissions,
    });
    await this.record(actor, 'role.created', id, { key, name: input.name, permissions });
    return this.get(id);
  }

  async update(
    id: string,
    input: z.infer<typeof roleUpdateSchema>,
    principal: Principal,
    actor: AuditActor,
  ): Promise<Role> {
    const before = await this.get(id);
    let permissions: string[] | undefined;
    let added: string[] = [];
    let removed: string[] = [];
    if (input.permissions) {
      permissions = [...new Set(input.permissions)].sort();
      added = permissions.filter((p) => !before.permissions.includes(p));
      removed = before.permissions.filter((p) => !permissions?.includes(p));
      if (added.length + removed.length === 0) {
        permissions = undefined;
      } else {
        if (before.isLocked) {
          throw new ConflictError('role_locked', 'The permissions of this role cannot change');
        }
        assertCanGrant(principal, [...added, ...removed]);
      }
    }
    const data = {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.description === undefined ? {} : { description: input.description }),
    };
    await this.repo.update(id, data, permissions);
    const details: Record<string, unknown> = { added, removed };
    if (input.name !== undefined && input.name !== before.name) {
      details.name = { from: before.name, to: input.name };
    }
    await this.record(actor, 'role.updated', id, details);
    return this.get(id);
  }

  async remove(id: string, actor: AuditActor): Promise<void> {
    const before = await this.get(id);
    if (before.isSystem) {
      throw new ConflictError('role_locked', 'Built-in roles cannot be deleted');
    }
    if (before.userCount > 0) throw new ConflictError('in_use', 'The role is still given to users');
    await this.repo.softDelete(id, this.now());
    await this.record(actor, 'role.deleted', id, { key: before.key, name: before.name });
  }

  private record(
    actor: AuditActor,
    action: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Role',
      entityId,
      details,
    });
  }
}
