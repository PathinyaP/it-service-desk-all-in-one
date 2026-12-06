import {
  idParamsSchema,
  userCreateSchema,
  userDetailSchema,
  userImportRequestSchema,
  userImportResultSchema,
  userListQuerySchema,
  userPageSchema,
  userPasswordSetSchema,
  userUpdateSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { principalOf } from '../rbac/guard.ts';
import { auditActor } from './routes.ts';
import type { UserAdminService } from './users-service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['users'], ...docs });
const detail = { description: 'The user', schema: userDetailSchema };
const ROLES_NOTE =
  'Giving or taking away a role needs every permission of that role yourself (403 `role_escalation`); the last active administrator keeps the `admin` role (409 `last_admin`).';

export function registerUserRoutes(app: FastifyInstance, users: UserAdminService): void {
  const base = '/api/v1/users';
  app.get(
    base,
    {
      config: {
        access: { anyOf: ['user.read', 'user.manage'] },
        docs: doc({
          summary: 'Search users',
          description: 'Sorted by name; `page`/`pageSize` paging with `total`.',
          query: userListQuerySchema,
          responses: { 200: { description: 'One page', schema: userPageSchema } },
        }),
      },
    },
    (request) => users.list(parseInput(userListQuerySchema, request.query)),
  );
  app.get(
    `${base}/:id`,
    {
      config: {
        access: { anyOf: ['user.read', 'user.manage'] },
        docs: doc({ summary: 'Get a user', params: idParamsSchema, responses: { 200: detail } }),
      },
    },
    (request) => users.get(parseInput(idParamsSchema, request.params).id),
  );
  app.post(
    base,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Create a user',
          description: `Email must be unique (409 \`email_taken\`). Without \`password\` the user cannot sign in until one is set. ${ROLES_NOTE}`,
          body: userCreateSchema,
          responses: { 201: detail },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(userCreateSchema, request.body);
      const user = await users.create(input, await principalOf(request), auditActor(request));
      return reply.status(201).send(user);
    },
  );
  app.patch(
    `${base}/:id`,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Change a user',
          description: `Only the fields sent change; \`roleIds\` replaces the role list. ${ROLES_NOTE}`,
          params: idParamsSchema,
          body: userUpdateSchema,
          responses: { 200: detail },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(userUpdateSchema, request.body);
      return users.update(id, input, await principalOf(request), auditActor(request));
    },
  );
  app.post(
    `${base}/:id/deactivate`,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Deactivate a user',
          description:
            'The user can no longer sign in and all their sessions end. Not yourself (409 `cannot_deactivate_self`), not the last active administrator (409 `last_admin`).',
          params: idParamsSchema,
          responses: { 200: detail },
        }),
      },
    },
    (request) =>
      users.setActive(parseInput(idParamsSchema, request.params).id, false, auditActor(request)),
  );
  app.post(
    `${base}/:id/activate`,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Activate a user again',
          params: idParamsSchema,
          responses: { 200: detail },
        }),
      },
    },
    (request) =>
      users.setActive(parseInput(idParamsSchema, request.params).id, true, auditActor(request)),
  );
  app.post(
    `${base}/:id/unlock`,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Unlock a user',
          description: 'Ends a lockout after too many failed sign-ins.',
          params: idParamsSchema,
          responses: { 200: detail },
        }),
      },
    },
    (request) => users.unlock(parseInput(idParamsSchema, request.params).id, auditActor(request)),
  );
  app.post(
    `${base}/:id/password`,
    {
      config: {
        access: 'user.manage',
        docs: doc({
          summary: "Set a user's password",
          description:
            'The password policy applies (400 `weak_password`). The user is signed out everywhere and old reset links stop working.',
          params: idParamsSchema,
          body: userPasswordSetSchema,
          responses: { 204: { description: 'Password set' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { password } = parseInput(userPasswordSetSchema, request.body);
      await users.setPassword(id, password, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.post(
    `${base}/import`,
    {
      // Up to ~1 M characters of CSV (UTF-8: Thai text takes 3 bytes per character).
      bodyLimit: 4 * 1024 * 1024,
      config: {
        access: 'user.manage',
        docs: doc({
          summary: 'Import users from CSV',
          description:
            'Header row with any of: `email` (required), `displayName`, `firstName`, `lastName`, `jobTitle`, `phone`, `employeeId`, `department` and `location` (code or name), `manager` (email), `roles` (role keys separated by `;`), `locale`, `timeZone`, `active` (true/false). Existing users (by email) are updated, only in the columns present. `dryRun` (default true) checks without saving. Nothing is saved when any row has an issue. Bad file or header: 400 `csv_invalid`.',
          body: userImportRequestSchema,
          responses: { 200: { description: 'Result per row', schema: userImportResultSchema } },
        }),
      },
    },
    async (request) => {
      const { csv, dryRun } = parseInput(userImportRequestSchema, request.body);
      return users.importCsv(csv, dryRun, await principalOf(request), auditActor(request));
    },
  );
}
