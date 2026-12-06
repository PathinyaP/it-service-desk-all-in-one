import type {
  Department,
  Location,
  Team,
  TeamDetail,
  departmentInputSchema,
  locationInputSchema,
  teamInputSchema,
  teamMembersInputSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import {
  AppError,
  ConflictError,
  NotFoundError,
  UnknownReferenceError,
} from '../../core/errors.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import type { OrgRepository } from './repo.ts';

/** Departments, locations and teams (FR-ADM-2). Every change is audited. */
export class OrgService {
  private readonly repo: OrgRepository;
  private readonly audit: AuditService;
  private readonly now: () => Date;

  constructor(options: { repo: OrgRepository; audit: AuditService; now?: () => Date }) {
    this.repo = options.repo;
    this.audit = options.audit;
    this.now = options.now ?? (() => new Date());
  }

  // --- departments ---

  listDepartments(): Promise<Department[]> {
    return this.repo.listDepartments();
  }

  async createDepartment(
    input: z.infer<typeof departmentInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    await this.checkDepartment(input);
    const id = await this.repo.createDepartment(input);
    await this.record(actor, 'org.department.created', 'Department', id, { ...input });
    return { id };
  }

  async updateDepartment(
    id: string,
    input: z.infer<typeof departmentInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    const before = await this.repo.findDepartment(id);
    if (!before) throw new NotFoundError();
    await this.checkDepartment(input, id);
    await this.repo.updateDepartment(id, input);
    await this.record(actor, 'org.department.updated', 'Department', id, changes(before, input));
  }

  async deleteDepartment(id: string, actor: AuditActor): Promise<void> {
    const before = await this.repo.findDepartment(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.departmentInUse(id)) {
      throw new ConflictError('in_use', 'The department still has users or sub-departments');
    }
    await this.repo.deleteDepartment(id, this.now());
    await this.record(actor, 'org.department.deleted', 'Department', id, { name: before.name });
  }

  private async checkDepartment(
    input: z.infer<typeof departmentInputSchema>,
    id?: string,
  ): Promise<void> {
    if (await this.repo.departmentNameTaken(input.name, id)) {
      throw new ConflictError('name_taken', 'A department with this name exists');
    }
    if (input.parentId) {
      if (!(await this.repo.findDepartment(input.parentId))) {
        throw new UnknownReferenceError('parentId');
      }
      // A department cannot sit below itself.
      if (id && (await this.repo.departmentAncestors(input.parentId)).includes(id)) {
        throw new AppError(400, 'validation_error', 'A department cannot be its own parent', {
          issues: [{ path: 'parentId', message: 'Creates a cycle' }],
        });
      }
    }
    if (input.managerId && !(await this.repo.existingUserIds([input.managerId])).size) {
      throw new UnknownReferenceError('managerId');
    }
  }

  // --- locations ---

  listLocations(): Promise<Location[]> {
    return this.repo.listLocations();
  }

  async createLocation(
    input: z.infer<typeof locationInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    if (await this.repo.locationNameTaken(input.name)) {
      throw new ConflictError('name_taken', 'A location with this name exists');
    }
    const id = await this.repo.createLocation(input);
    await this.record(actor, 'org.location.created', 'Location', id, { ...input });
    return { id };
  }

  async updateLocation(
    id: string,
    input: z.infer<typeof locationInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    const before = await this.repo.findLocation(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.locationNameTaken(input.name, id)) {
      throw new ConflictError('name_taken', 'A location with this name exists');
    }
    await this.repo.updateLocation(id, input);
    await this.record(actor, 'org.location.updated', 'Location', id, changes(before, input));
  }

  async deleteLocation(id: string, actor: AuditActor): Promise<void> {
    const before = await this.repo.findLocation(id);
    if (!before) throw new NotFoundError();
    if (await this.repo.locationInUse(id)) {
      throw new ConflictError('in_use', 'The location still has users');
    }
    await this.repo.deleteLocation(id, this.now());
    await this.record(actor, 'org.location.deleted', 'Location', id, { name: before.name });
  }

  // --- teams ---

  listTeams(): Promise<Team[]> {
    return this.repo.listTeams();
  }

  async getTeam(id: string): Promise<TeamDetail> {
    const team = await this.repo.findTeam(id);
    if (!team) throw new NotFoundError();
    return team;
  }

  async createTeam(
    input: z.infer<typeof teamInputSchema>,
    actor: AuditActor,
  ): Promise<{ id: string }> {
    if (await this.repo.teamNameTaken(input.name)) {
      throw new ConflictError('name_taken', 'A team with this name exists');
    }
    const id = await this.repo.createTeam(input);
    await this.record(actor, 'org.team.created', 'Team', id, { ...input });
    return { id };
  }

  async updateTeam(
    id: string,
    input: z.infer<typeof teamInputSchema>,
    actor: AuditActor,
  ): Promise<void> {
    const before = await this.getTeam(id);
    if (await this.repo.teamNameTaken(input.name, id)) {
      throw new ConflictError('name_taken', 'A team with this name exists');
    }
    await this.repo.updateTeam(id, input);
    const { name, email, description, isActive } = before;
    await this.record(
      actor,
      'org.team.updated',
      'Team',
      id,
      changes({ name, email, description, isActive }, input),
    );
  }

  async deleteTeam(id: string, actor: AuditActor): Promise<void> {
    const before = await this.getTeam(id);
    if (await this.repo.teamInUse(id)) {
      throw new ConflictError('in_use', 'The team still has members');
    }
    await this.repo.deleteTeam(id, this.now());
    await this.record(actor, 'org.team.deleted', 'Team', id, { name: before.name });
  }

  async setTeamMembers(
    id: string,
    input: z.infer<typeof teamMembersInputSchema>,
    actor: AuditActor,
  ): Promise<TeamDetail> {
    const before = await this.getTeam(id);
    // Last entry wins when a user is listed twice.
    const members = [...new Map(input.members.map((m) => [m.userId, m])).values()];
    const known = await this.repo.existingUserIds(members.map((m) => m.userId));
    if (members.some((m) => !known.has(m.userId))) throw new UnknownReferenceError('userId');
    await this.repo.replaceTeamMembers(id, members);
    const beforeIds = new Set(before.members.map((m) => m.userId));
    const afterIds = new Set(members.map((m) => m.userId));
    await this.record(actor, 'org.team.members_changed', 'Team', id, {
      added: [...afterIds].filter((u) => !beforeIds.has(u)),
      removed: [...beforeIds].filter((u) => !afterIds.has(u)),
      leads: members.filter((m) => m.isLead).map((m) => m.userId),
    });
    return this.getTeam(id);
  }

  private record(
    actor: AuditActor,
    action: string,
    entity: string,
    entityId: string,
    details: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity,
      entityId,
      details,
    });
  }
}

/** `{ field: { from, to } }` for the fields that changed. */
export function changes(
  before: object,
  after: object,
): Record<string, { from: unknown; to: unknown }> {
  const out: Record<string, { from: unknown; to: unknown }> = {};
  const old = before as Readonly<Record<string, unknown>>;
  for (const [key, value] of Object.entries(after)) {
    if (value === undefined || !(key in before)) continue;
    if (JSON.stringify(old[key]) !== JSON.stringify(value)) {
      out[key] = { from: old[key], to: value };
    }
  }
  return out;
}
