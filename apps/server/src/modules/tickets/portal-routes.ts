import { idParamsSchema, surveyInputSchema, ticketReopenSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { ValidationError } from '../../core/errors.ts';
import { sanitizeRichText } from '../../core/html.ts';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import { isBlank, type CommentService } from './comments.ts';
import type { TicketService } from './service.ts';

const READ: RouteAccess = { anyOf: ['ticket.read.own', 'ticket.read.team', 'ticket.read.all'] };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['tickets'], ...docs });
const done = { 204: { description: 'Done' } } as const;
const OWN =
  'Requester or "on behalf of" user only (403 otherwise); 409 `invalid_status_change` when the ' +
  'ticket is not in a state that allows it.';

/** What end users do on their own tickets from the portal (FR-PRT-4). */
export function registerPortalRoutes(
  app: FastifyInstance,
  tickets: TicketService,
  comments: CommentService,
): void {
  const base = '/api/v1/tickets/:id';

  app.post(
    `${base}/cancel`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Cancel my ticket',
          description: `NEW, OPEN or PENDING → CANCELLED. ${OWN}`,
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await tickets.requesterMove(id, 'cancel', await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/accept`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Accept the solution',
          description: `RESOLVED → CLOSED. ${OWN}`,
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await tickets.requesterMove(id, 'accept', await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/reopen`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Reopen my ticket',
          description:
            `RESOLVED → OPEN within \`tickets.reopenDays\` (409 \`reopen_expired\` after). The ` +
            `reason is added as a public reply. ${OWN}`,
          params: idParamsSchema,
          body: ticketReopenSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketReopenSchema, request.body);
      if (isBlank(sanitizeRichText(input.bodyHtml))) {
        throw new ValidationError([{ path: 'bodyHtml', message: 'Tell us what is still wrong' }]);
      }
      const principal = await principalOf(request);
      await tickets.requesterMove(id, 'reopen', principal);
      await comments.create(id, { ...input, visibility: 'PUBLIC' }, principal);
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/survey`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Rate my ticket (CSAT)',
          description: `1–5 and an optional comment, once (409 \`survey_done\`). Resolved or closed tickets. ${OWN}`,
          params: idParamsSchema,
          body: surveyInputSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const answer = parseInput(surveyInputSchema, request.body);
      await tickets.answerSurvey(id, answer, await principalOf(request));
      return reply.status(204).send();
    },
  );
}
