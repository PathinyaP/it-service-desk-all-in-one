import { commentCreateSchema, commentSchema, idParamsSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import type { CommentService } from './comments.ts';

const READ: RouteAccess = { anyOf: ['ticket.read.own', 'ticket.read.team', 'ticket.read.all'] };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['tickets'], ...docs });

export function registerCommentRoutes(app: FastifyInstance, comments: CommentService): void {
  const path = '/api/v1/tickets/:id/comments';

  app.get(
    path,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Conversation of a ticket',
          description: 'Oldest first. Internal notes only with `ticket.internal.read`.',
          params: idParamsSchema,
          responses: { 200: { description: 'Comments', schema: z.array(commentSchema) } },
        }),
      },
    },
    async (request) =>
      comments.list(parseInput(idParamsSchema, request.params).id, await principalOf(request)),
  );

  app.post(
    path,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Reply or add an internal note',
          description:
            'Rich text is sanitised. Public replies: the requester, or anyone who may work the ' +
            'ticket. Internal notes need `ticket.internal.write`. `attachmentIds` are your own ' +
            'pending uploads. 409 `invalid_status_change` on closed tickets, `ticket_merged` on ' +
            'merged ones.',
          params: idParamsSchema,
          body: commentCreateSchema,
          responses: {
            201: { description: 'Created', schema: z.object({ id: z.string() }) },
          },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(commentCreateSchema, request.body);
      return reply.status(201).send(await comments.create(id, input, await principalOf(request)));
    },
  );
}
