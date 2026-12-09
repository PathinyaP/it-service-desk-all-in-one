import {
  idParamsSchema,
  recurringCostInputSchema,
  recurringCostListQuerySchema,
  recurringCostSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { RecurringCostService } from './recurring.ts';

const READ: RouteAccess = { anyOf: ['expense.read', 'expense.manage'] };
const MANAGE: RouteAccess = 'expense.manage';
const done = { 204: { description: 'Done' } };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['budget'], ...docs });
const INPUT_NOTES =
  '`amount` is one term in `currency` (empty = base currency, rate 1; else `fxRate` to base). Charges fall on `startDate` and every term after it. The daily job ends the cost after `endDate`, or at `nextRenewalDate` when NOTICE_GIVEN; with `autoRenew` it moves `nextRenewalDate` by whole terms once passed. Audited.';

export function registerRecurringRoutes(
  app: FastifyInstance,
  recurring: RecurringCostService,
): void {
  const base = '/api/v1/recurring-costs';
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List recurring costs',
          description: 'Soonest renewal first.',
          query: recurringCostListQuerySchema,
          responses: {
            200: { description: 'Recurring costs', schema: z.array(recurringCostSchema) },
          },
        }),
      },
    },
    (request) => recurring.list(parseInput(recurringCostListQuerySchema, request.query).status),
  );
  app.post(
    base,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Add a recurring cost',
          description: INPUT_NOTES,
          body: recurringCostInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(recurringCostInputSchema, request.body);
      return reply.status(201).send(await recurring.create(input, auditActor(request)));
    },
  );
  app.put(
    `${base}/:id`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Change a recurring cost',
          description: `${INPUT_NOTES} A changed \`nextRenewalDate\` gets its own renewal notice.`,
          params: idParamsSchema,
          body: recurringCostInputSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await recurring.update(
        id,
        parseInput(recurringCostInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );
  app.delete(
    `${base}/:id`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Delete a recurring cost',
          description: 'Soft delete; its expenses stay. Audited.',
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await recurring.remove(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
