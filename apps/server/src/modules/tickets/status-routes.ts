import {
  idParamsSchema,
  statusCreateSchema,
  statusInputSchema,
  statusOrderSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { StatusService } from './statuses.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['servicedesk'], ...docs });
const ACCESS = 'settings.servicedesk.write';
const base = '/api/v1/ticket-statuses';

/** Admin of the status list. Reading it is `GET /ticket-statuses` (tickets routes). */
export function registerStatusRoutes(app: FastifyInstance, statuses: StatusService): void {
  app.post(
    base,
    {
      config: {
        access: ACCESS,
        docs: doc({
          summary: 'Create a status',
          description: 'Added at the end of the list. 409 `name_taken` for a used key.',
          body: statusCreateSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(statusCreateSchema, request.body);
      return reply.status(201).send(await statuses.create(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/order`,
    {
      config: {
        access: ACCESS,
        docs: doc({
          summary: 'Reorder statuses',
          description: 'Every status id exactly once, in the wanted order.',
          body: statusOrderSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { ids } = parseInput(statusOrderSchema, request.body);
      await statuses.reorder(ids, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: ACCESS,
        docs: doc({
          summary: 'Change a status',
          description:
            'The key never changes. 409 `in_use` when tickets use it and the category changes; ' +
            '409 `status_required` when a category would have no active status or no default is left.',
          params: idParamsSchema,
          body: statusInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await statuses.update(id, parseInput(statusInputSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: ACCESS,
        docs: doc({
          summary: 'Delete an unused status',
          description: '409 `in_use` when tickets use it — deactivate it instead.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await statuses.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
