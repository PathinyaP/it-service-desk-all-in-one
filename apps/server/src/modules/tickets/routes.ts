import {
  idParamsSchema,
  ticketAssignSchema,
  ticketBulkResultSchema,
  ticketBulkSchema,
  ticketConvertSchema,
  ticketCreateSchema,
  ticketDetailSchema,
  ticketEventSchema,
  ticketIdentitySchema,
  ticketLinkCreateSchema,
  ticketLinkParamsSchema,
  ticketListQuerySchema,
  ticketMergeSchema,
  ticketPageSchema,
  ticketParentSchema,
  ticketPrioritySchema,
  ticketStatusChangeSchema,
  ticketStatusSchema,
  ticketUpdateSchema,
  exportFormatSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { sendTable } from '../../core/table-export.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import type { TicketService } from './service.ts';

/** Route gates; the service checks the row scope (own / team / all) on top. */
const READ: RouteAccess = { anyOf: ['ticket.read.own', 'ticket.read.team', 'ticket.read.all'] };
const UPDATE: RouteAccess = { anyOf: ['ticket.update.team', 'ticket.update.all'] };
const LINK: RouteAccess = 'ticket.merge';
const created = { description: 'Created', schema: z.object({ id: z.string() }) };
const saved = { 204: { description: 'Saved' } } as const;
const ticketExportQuery = ticketListQuerySchema
  .omit({ page: true, pageSize: true })
  .extend({ format: exportFormatSchema });
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['tickets'], ...docs });

export function registerTicketRoutes(app: FastifyInstance, tickets: TicketService): void {
  const base = '/api/v1/tickets';

  app.get(
    '/api/v1/ticket-statuses',
    {
      config: {
        access: {
          anyOf: [
            'ticket.read.own',
            'ticket.read.team',
            'ticket.read.all',
            'settings.read',
            'settings.servicedesk.write',
          ],
        },
        docs: doc({
          summary: 'List ticket statuses',
          description: 'Includes inactive statuses (old tickets may still show them).',
          responses: { 200: { description: 'Statuses', schema: z.array(ticketStatusSchema) } },
        }),
      },
    },
    () => tickets.listStatuses(),
  );

  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List tickets',
          description:
            'Only tickets you may see: your own, your teams’ or all, by permission. Newest first.',
          query: ticketListQuerySchema,
          responses: { 200: { description: 'Page of tickets', schema: ticketPageSchema } },
        }),
      },
    },
    async (request) =>
      tickets.list(parseInput(ticketListQuerySchema, request.query), await principalOf(request)),
  );

  app.post(
    base,
    {
      config: {
        access: 'ticket.create',
        docs: doc({
          summary: 'Create a ticket',
          description:
            'Requesters create tickets for themselves. Agents may also set the requester, team, ' +
            'assignee and source. Priority comes from the impact × urgency matrix. The number is ' +
            '`<prefix>-<year>-<5 digits>` (setting `tickets.numberPrefixes`).',
          body: ticketCreateSchema,
          responses: {
            201: {
              description: 'Created',
              schema: z.object({ id: z.string(), number: z.string() }),
            },
          },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(ticketCreateSchema, request.body);
      return reply.status(201).send(await tickets.create(input, await principalOf(request)));
    },
  );

  app.post(
    `${base}/bulk`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Change many tickets',
          description:
            'Assign, change the status or set the priority of up to 100 tickets. Each ticket follows ' +
            'the normal rules; refused ones are listed with their error `code`, the rest are changed.',
          body: ticketBulkSchema,
          responses: { 200: { description: 'Result per ticket', schema: ticketBulkResultSchema } },
        }),
      },
    },
    async (request) =>
      tickets.bulk(parseInput(ticketBulkSchema, request.body), await principalOf(request)),
  );

  app.get(
    `${base}/export`,
    {
      config: {
        access: 'report.export',
        docs: doc({
          summary: 'Export tickets (CSV or XLSX)',
          description:
            'The ticket list with the same filters (no paging), newest first, at most 10 000 rows; only tickets you may see.',
          query: ticketExportQuery,
          responses: { 200: { description: 'CSV or XLSX file', binary: true } },
        }),
      },
    },
    async (request, reply) => {
      const { format, ...query } = parseInput(ticketExportQuery, request.query);
      return sendTable(
        reply,
        'tickets',
        await tickets.exportRows(query, await principalOf(request)),
        format,
      );
    },
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Get a ticket',
          params: idParamsSchema,
          responses: { 200: { description: 'Ticket', schema: ticketDetailSchema } },
        }),
      },
    },
    async (request) =>
      tickets.get(parseInput(idParamsSchema, request.params).id, await principalOf(request)),
  );

  app.get(
    `${base}/:id/history`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Ticket history',
          description: 'Who changed what and when (FR-TKT-7), oldest first.',
          params: idParamsSchema,
          responses: { 200: { description: 'Events', schema: z.array(ticketEventSchema) } },
        }),
      },
    },
    async (request) =>
      tickets.history(parseInput(idParamsSchema, request.params).id, await principalOf(request)),
  );

  app.patch(
    `${base}/:id`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Change ticket fields',
          description:
            'Leave a field out to keep it. 409 `invalid_status_change` on closed or cancelled ' +
            'tickets, `ticket_merged` on merged ones.',
          params: idParamsSchema,
          body: ticketUpdateSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketUpdateSchema, request.body);
      await tickets.update(id, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/priority`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Override the priority',
          description: 'A reason is required. `{"priority": null}` returns to the matrix.',
          params: idParamsSchema,
          body: ticketPrioritySchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketPrioritySchema, request.body);
      await tickets.setPriority(id, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/assignment`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Assign team and assignee',
          description:
            'Taking a ticket yourself needs no assign permission; assigning others needs ' +
            '`ticket.assign.all`, or `ticket.assign.team` within your teams. The assignee must be ' +
            'in the team (400 `invalid_assignee`). A NEW ticket moves to OPEN when assigned.',
          params: idParamsSchema,
          body: ticketAssignSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketAssignSchema, request.body);
      await tickets.assign(id, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/status`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Change the status',
          description:
            'Moves follow the status categories (409 `invalid_status_change`). Resolving needs ' +
            'a resolution code and note (400 `resolution_required`, lists the `codes`), and a ' +
            'verified identity when the category asks for it (409 `identity_check_required`).',
          params: idParamsSchema,
          body: ticketStatusChangeSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketStatusChangeSchema, request.body);
      await tickets.changeStatus(id, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/identity`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Confirm the requester’s identity',
          description:
            'The agent checked who is asking (FR-TKT-12). `method` is one of the setting ' +
            '`security.identityCheck.methods` (400 `invalid_identity_method`). Written to the ' +
            'history and the audit log; reopening the ticket or changing "on behalf of" clears it.',
          params: idParamsSchema,
          body: ticketIdentitySchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketIdentitySchema, request.body);
      await tickets.verifyIdentity(id, input, await principalOf(request), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/type`,
    {
      config: {
        access: UPDATE,
        docs: doc({
          summary: 'Convert incident ↔ service request',
          description: 'The ticket number stays the same.',
          params: idParamsSchema,
          body: ticketConvertSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { type } = parseInput(ticketConvertSchema, request.body);
      await tickets.convert(id, type, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/merge`,
    {
      config: {
        access: LINK,
        docs: doc({
          summary: 'Merge into another ticket',
          description:
            'This ticket is closed as a duplicate of `targetId` and linked to it. Both need ' +
            'work access; the target must be open.',
          params: idParamsSchema,
          body: ticketMergeSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { targetId } = parseInput(ticketMergeSchema, request.body);
      await tickets.merge(id, targetId, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/links`,
    {
      config: {
        access: LINK,
        docs: doc({
          summary: 'Link to another ticket',
          description: '409 `link_exists` when the same link is there already.',
          params: idParamsSchema,
          body: ticketLinkCreateSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(ticketLinkCreateSchema, request.body);
      return reply.status(201).send(await tickets.link(id, input, await principalOf(request)));
    },
  );

  app.delete(
    `${base}/:id/links/:linkId`,
    {
      config: {
        access: LINK,
        docs: doc({
          summary: 'Remove a link',
          params: ticketLinkParamsSchema,
          responses: { 204: { description: 'Removed' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, linkId } = parseInput(ticketLinkParamsSchema, request.params);
      await tickets.unlink(id, linkId, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${base}/:id/parent`,
    {
      config: {
        access: LINK,
        docs: doc({
          summary: 'Set the parent ticket',
          description: '`null` detaches. 409 `invalid_parent` for loops.',
          params: idParamsSchema,
          body: ticketParentSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { parentId } = parseInput(ticketParentSchema, request.body);
      await tickets.setParent(id, parentId, await principalOf(request));
      return reply.status(204).send();
    },
  );
}
