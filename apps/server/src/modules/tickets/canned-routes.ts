import {
  cannedInputSchema,
  cannedListQuerySchema,
  cannedRenderedSchema,
  cannedRenderSchema,
  cannedResponseSchema,
  idParamsSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import type { CannedService } from './canned.ts';

/** People who reply to tickets; shared responses additionally need `canned.manage`. */
const DESK: RouteAccess = { anyOf: ['ticket.update.team', 'ticket.update.all', 'canned.manage'] };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['tickets'], ...docs });
const base = '/api/v1/canned-responses';
const SHARED =
  '`isShared` (for everyone, or one `teamId`) needs `canned.manage` (403); personal ones belong ' +
  'to their owner. The body is sanitised; placeholders: `{{requester.firstName}}`, ' +
  '`{{requester.name}}`, `{{ticket.number}}`, `{{ticket.title}}`, `{{agent.name}}`.';

export function registerCannedRoutes(app: FastifyInstance, canned: CannedService): void {
  app.get(
    base,
    {
      config: {
        access: DESK,
        docs: doc({
          summary: 'Canned responses I can use',
          description: 'My personal ones and the shared ones for everyone or my teams, by title.',
          query: cannedListQuerySchema,
          responses: { 200: { description: 'List', schema: z.array(cannedResponseSchema) } },
        }),
      },
    },
    async (request) => {
      const { search } = parseInput(cannedListQuerySchema, request.query);
      return canned.list(await principalOf(request), search);
    },
  );

  app.post(
    base,
    {
      config: {
        access: DESK,
        docs: doc({
          summary: 'Create a canned response',
          description: SHARED,
          body: cannedInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(cannedInputSchema, request.body);
      const created = await canned.create(input, await principalOf(request), auditActor(request));
      return reply.status(201).send(created);
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: DESK,
        docs: doc({
          summary: 'Change a canned response',
          description: SHARED,
          params: idParamsSchema,
          body: cannedInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(cannedInputSchema, request.body);
      await canned.update(id, input, await principalOf(request), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: DESK,
        docs: doc({
          summary: 'Delete a canned response',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await canned.delete(id, await principalOf(request), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/render`,
    {
      config: {
        access: DESK,
        docs: doc({
          summary: 'Fill a canned response for a ticket',
          description: 'Placeholders replaced (values HTML-escaped) for a ticket you can read.',
          params: idParamsSchema,
          body: cannedRenderSchema,
          responses: { 200: { description: 'Body to insert', schema: cannedRenderedSchema } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { ticketId } = parseInput(cannedRenderSchema, request.body);
      return canned.render(id, ticketId, await principalOf(request));
    },
  );
}
