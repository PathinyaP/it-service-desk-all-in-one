import {
  departmentInputSchema,
  departmentSchema,
  idParamsSchema,
  locationInputSchema,
  locationSchema,
  teamDetailSchema,
  teamInputSchema,
  teamMembersInputSchema,
  teamSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { OrgService } from './service.ts';

/** Pickers in the user form, the directory, budget lines and expenses (cost centres) need the lists too. */
const READ: RouteAccess = {
  anyOf: ['org.manage', 'user.read', 'user.manage', 'budget.manage', 'expense.manage'],
};
const WRITE: RouteAccess = 'org.manage';
const created = { description: 'Created', schema: z.object({ id: z.string() }) };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['org'], ...docs });

export function registerOrgRoutes(app: FastifyInstance, org: OrgService): void {
  // --- departments ---
  const departments = '/api/v1/departments';
  app.get(
    departments,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List departments',
          description: '`userCount` counts active users.',
          responses: { 200: { description: 'Departments', schema: z.array(departmentSchema) } },
        }),
      },
    },
    () => org.listDepartments(),
  );
  app.post(
    departments,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a department',
          description: 'Name must be unique (409 `name_taken`).',
          body: departmentInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(departmentInputSchema, request.body);
      return reply.status(201).send(await org.createDepartment(input, auditActor(request)));
    },
  );
  app.put(
    `${departments}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a department',
          params: idParamsSchema,
          body: departmentInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(departmentInputSchema, request.body);
      await org.updateDepartment(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    `${departments}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a department',
          description: '409 `in_use` while users or sub-departments belong to it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await org.deleteDepartment(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  // --- locations ---
  const locations = '/api/v1/locations';
  app.get(
    locations,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List locations',
          responses: { 200: { description: 'Locations', schema: z.array(locationSchema) } },
        }),
      },
    },
    () => org.listLocations(),
  );
  app.post(
    locations,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a location',
          description: '`timeZone` is an IANA name (e.g. `Asia/Bangkok`).',
          body: locationInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(locationInputSchema, request.body);
      return reply.status(201).send(await org.createLocation(input, auditActor(request)));
    },
  );
  app.put(
    `${locations}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a location',
          params: idParamsSchema,
          body: locationInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(locationInputSchema, request.body);
      await org.updateLocation(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    `${locations}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a location',
          description: '409 `in_use` while users are at it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await org.deleteLocation(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  // --- teams ---
  const teams = '/api/v1/teams';
  app.get(
    teams,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List teams',
          description: '`leads` are display names of the team leads.',
          responses: { 200: { description: 'Teams', schema: z.array(teamSchema) } },
        }),
      },
    },
    () => org.listTeams(),
  );
  app.get(
    `${teams}/:id`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Get a team with its members',
          params: idParamsSchema,
          responses: { 200: { description: 'Team', schema: teamDetailSchema } },
        }),
      },
    },
    (request) => org.getTeam(parseInput(idParamsSchema, request.params).id),
  );
  app.post(
    teams,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a team',
          body: teamInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(teamInputSchema, request.body);
      return reply.status(201).send(await org.createTeam(input, auditActor(request)));
    },
  );
  app.put(
    `${teams}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a team',
          description: 'Members are set with `PUT /teams/{id}/members`.',
          params: idParamsSchema,
          body: teamInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(teamInputSchema, request.body);
      await org.updateTeam(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.put(
    `${teams}/:id/members`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Set the team members',
          description: 'Replaces the whole list; `isLead` marks team leads.',
          params: idParamsSchema,
          body: teamMembersInputSchema,
          responses: { 200: { description: 'Team', schema: teamDetailSchema } },
        }),
      },
    },
    (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(teamMembersInputSchema, request.body);
      return org.setTeamMembers(id, input, auditActor(request));
    },
  );
  app.delete(
    `${teams}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a team',
          description:
            '409 `in_use` while it has members. To keep a team for history, set `isActive` to false instead.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await org.deleteTeam(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
