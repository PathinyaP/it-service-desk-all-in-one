import { idParamsSchema, roleCreateSchema, roleSchema, roleUpdateSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import { principalOf } from './guard.ts';
import type { RoleService } from './roles-service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['roles'], ...docs });
const ESCALATION =
  'You can only add or remove permissions you hold yourself (403 `role_escalation`).';

export function registerRoleRoutes(app: FastifyInstance, roles: RoleService): void {
  const base = '/api/v1/roles';
  app.get(
    base,
    {
      config: {
        // The user form lists roles to pick from.
        access: { anyOf: ['role.manage', 'user.manage', 'user.read'] },
        docs: doc({
          summary: 'List roles',
          description: 'With their permission keys and how many users have them.',
          responses: { 200: { description: 'Roles', schema: z.array(roleSchema) } },
        }),
      },
    },
    () => roles.list(),
  );
  app.get(
    `${base}/:id`,
    {
      config: {
        access: { anyOf: ['role.manage', 'user.manage', 'user.read'] },
        docs: doc({
          summary: 'Get a role',
          params: idParamsSchema,
          responses: { 200: { description: 'Role', schema: roleSchema } },
        }),
      },
    },
    (request) => roles.get(parseInput(idParamsSchema, request.params).id),
  );
  app.post(
    base,
    {
      config: {
        access: 'role.manage',
        docs: doc({
          summary: 'Create a role',
          description: `The key is made from the name. ${ESCALATION}`,
          body: roleCreateSchema,
          responses: { 201: { description: 'Created', schema: roleSchema } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(roleCreateSchema, request.body);
      const role = await roles.create(input, await principalOf(request), auditActor(request));
      return reply.status(201).send(role);
    },
  );
  app.patch(
    `${base}/:id`,
    {
      config: {
        access: 'role.manage',
        docs: doc({
          summary: 'Change a role',
          description: `\`permissions\` replaces the list. The \`admin\` role's permissions are locked (409 \`role_locked\`). ${ESCALATION}`,
          params: idParamsSchema,
          body: roleUpdateSchema,
          responses: { 200: { description: 'Role', schema: roleSchema } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(roleUpdateSchema, request.body);
      return roles.update(id, input, await principalOf(request), auditActor(request));
    },
  );
  app.delete(
    `${base}/:id`,
    {
      config: {
        access: 'role.manage',
        docs: doc({
          summary: 'Delete a role',
          description:
            'Built-in roles cannot be deleted (409 `role_locked`); a role given to users gives 409 `in_use`.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      await roles.remove(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
