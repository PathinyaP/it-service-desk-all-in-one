import {
  budgetImportRequestSchema,
  budgetImportResultSchema,
  budgetLineInputSchema,
  budgetPlanCreateSchema,
  budgetPlanDetailSchema,
  budgetPlanListQuerySchema,
  budgetPlanSummarySchema,
  budgetPlanUpdateSchema,
  budgetTransferInputSchema,
  idParamsSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import type { AuditActor } from '../audit/service.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { BudgetPlanService } from './plans.ts';

const READ: RouteAccess = { anyOf: ['budget.read', 'budget.manage', 'budget.approve'] };
const MANAGE: RouteAccess = 'budget.manage';
const APPROVE: RouteAccess = 'budget.approve';
const created = { description: 'Created', schema: z.object({ id: z.string() }) };
const done = { 204: { description: 'Done' } };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['budget'], ...docs });

export function registerBudgetPlanRoutes(app: FastifyInstance, plans: BudgetPlanService): void {
  const base = '/api/v1/budget-plans';
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List budget plans',
          description: "Newest year and version first. `isActive` marks each year's active plan.",
          query: budgetPlanListQuerySchema,
          responses: { 200: { description: 'Plans', schema: z.array(budgetPlanSummarySchema) } },
        }),
      },
    },
    (request) => plans.list(parseInput(budgetPlanListQuerySchema, request.query).fiscalYear),
  );
  app.post(
    base,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Create a draft plan',
          description:
            "One DRAFT or SUBMITTED plan per year (409 `budget_draft_exists`). `source`: `EMPTY`, `ACTIVE` (next version of the year's active plan, current amounts) or `PREVIOUS_YEAR` (lines of last year's active plan; amounts with `copyAmounts`). No plan to copy: 409 `budget_source_missing`.",
          body: budgetPlanCreateSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(budgetPlanCreateSchema, request.body);
      return reply.status(201).send(await plans.create(input, auditActor(request)));
    },
  );
  app.get(
    `${base}/:id`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Get a plan with its lines and transfers',
          params: idParamsSchema,
          responses: { 200: { description: 'Plan', schema: budgetPlanDetailSchema } },
        }),
      },
    },
    (request) => plans.get(parseInput(idParamsSchema, request.params).id),
  );
  app.put(
    `${base}/:id`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Rename a draft plan',
          description: 'DRAFT only (409 `budget_status`).',
          params: idParamsSchema,
          body: budgetPlanUpdateSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await plans.update(id, parseInput(budgetPlanUpdateSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    `${base}/:id`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Delete a draft plan',
          description: 'DRAFT only (409 `budget_status`).',
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      await plans.remove(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );

  const actions: [string, RouteAccess, string, (id: string, actor: AuditActor) => Promise<void>][] =
    [
      ['submit', MANAGE, 'Submit a draft plan for approval', (id, a) => plans.submit(id, a)],
      [
        'return',
        APPROVE,
        'Send a submitted plan back to draft',
        (id, a) => plans.returnToDraft(id, a),
      ],
      [
        'approve',
        APPROVE,
        'Approve a submitted plan (it becomes the active version)',
        (id, a) => plans.approve(id, a),
      ],
      [
        'lock',
        APPROVE,
        'Lock the year: every approved version of it',
        (id, a) => plans.lockYear(id, a),
      ],
    ];
  for (const [action, access, summary, run] of actions) {
    app.post(
      `${base}/:id/${action}`,
      {
        config: {
          access,
          docs: doc({
            summary,
            description: 'Wrong status: 409 `budget_status`.',
            params: idParamsSchema,
            responses: done,
          }),
        },
      },
      async (request, reply) => {
        await run(parseInput(idParamsSchema, request.params).id, auditActor(request));
        return reply.status(204).send();
      },
    );
  }

  // --- lines ---
  app.post(
    `${base}/:id/lines`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Add a line to a draft plan',
          description:
            'Without `periods` the annual amount is spread evenly (rest in period 12). Periods must add up to the annual amount (400).',
          params: idParamsSchema,
          body: budgetLineInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(budgetLineInputSchema, request.body);
      return reply.status(201).send(await plans.addLine(id, input, auditActor(request)));
    },
  );
  app.put(
    '/api/v1/budget-lines/:id',
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Change a line of a draft plan',
          params: idParamsSchema,
          body: budgetLineInputSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(budgetLineInputSchema, request.body);
      await plans.updateLine(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    '/api/v1/budget-lines/:id',
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Delete a line of a draft plan',
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      await plans.removeLine(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.post(
    `${base}/:id/import`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Import lines into a draft plan (CSV or XLSX)',
          description:
            '`mapping` names, for each column (`category` code or name and `department` cost centre, code or name required; `description`, `annualAmount`, `owner` (email), `system` (code or name), `notes`, `p1`…`p12`), the header in the file. Periods given: they make the annual amount (must match `annualAmount` when both are given); otherwise the annual amount is spread evenly. Lines are added, never matched. `dryRun` (default true) checks only; nothing is saved when any row has an issue. Bad file or mapping: 400 `csv_invalid`.',
          params: idParamsSchema,
          body: budgetImportRequestSchema,
          responses: {
            200: { description: 'Import plan or result', schema: budgetImportResultSchema },
          },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      return plans.importLines(
        id,
        parseInput(budgetImportRequestSchema, request.body),
        auditActor(request),
      );
    },
  );

  // --- transfers ---
  app.post(
    `${base}/:id/transfers`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Request a transfer between two lines',
          description:
            "Only on the year's active APPROVED plan (409 `budget_status`). The amount must fit what the source line has left in that period, counting pending transfers (409 `budget_transfer_exceeds`).",
          params: idParamsSchema,
          body: budgetTransferInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(budgetTransferInputSchema, request.body);
      return reply.status(201).send(await plans.requestTransfer(id, input, auditActor(request)));
    },
  );
  for (const approve of [true, false]) {
    app.post(
      `/api/v1/budget-transfers/:id/${approve ? 'approve' : 'reject'}`,
      {
        config: {
          access: APPROVE,
          docs: doc({
            summary: approve ? 'Approve a transfer' : 'Reject a transfer',
            description: 'PENDING only (409 `budget_status`).',
            params: idParamsSchema,
            responses: done,
          }),
        },
      },
      async (request, reply) => {
        const { id } = parseInput(idParamsSchema, request.params);
        await plans.decideTransfer(id, approve, auditActor(request));
        return reply.status(204).send();
      },
    );
  }
}
