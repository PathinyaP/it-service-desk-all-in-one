import {
  commitmentListQuerySchema,
  commitmentSchema,
  ticketEstimateSchema,
  expenseCreateSchema,
  expenseDetailSchema,
  expenseImportRequestSchema,
  expenseImportResultSchema,
  expenseLineOptionSchema,
  expenseLineQuerySchema,
  expenseListQuerySchema,
  expenseSchema,
  expenseSettingsSchema,
  expenseUpdateSchema,
  expenseVoidSchema,
  idParamsSchema,
  exportFormatSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { sendTable } from '../../core/table-export.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { CommitmentService } from './commitments.ts';
import type { ExpenseService } from './expenses.ts';

const expenseExportQuery = expenseListQuerySchema.extend({ format: exportFormatSchema });

const READ: RouteAccess = { anyOf: ['expense.read', 'expense.manage'] };
const MANAGE: RouteAccess = 'expense.manage';
const done = { 204: { description: 'Done' } };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['budget'], ...docs });

export function registerExpenseRoutes(
  app: FastifyInstance,
  expenses: ExpenseService,
  commitments: CommitmentService,
): void {
  app.get(
    '/api/v1/commitments',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List commitments',
          description:
            'Money held for approved catalogue requests until their expenses are recorded (newest first, at most 1000). `outstanding` = amount minus RECORDED expenses on the ticket.',
          query: commitmentListQuerySchema,
          responses: { 200: { description: 'Commitments', schema: z.array(commitmentSchema) } },
        }),
      },
    },
    (request) => commitments.list(parseInput(commitmentListQuerySchema, request.query)),
  );
  for (const [action, summary] of [
    ['release', 'Release a commitment'],
    ['cancel', 'Cancel a commitment'],
  ] as const) {
    app.post(
      `/api/v1/commitments/:id/${action}`,
      {
        config: {
          access: MANAGE,
          docs: doc({
            summary,
            description: 'Only an OPEN commitment; else 409 `commitment_status`. Audited.',
            params: idParamsSchema,
            responses: done,
          }),
        },
      },
      async (request, reply) => {
        const { id } = parseInput(idParamsSchema, request.params);
        await commitments[action](id, auditActor(request));
        return reply.status(204).send();
      },
    );
  }
  app.put(
    '/api/v1/tickets/:id/estimated-cost',
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Set the estimated cost of a request',
          description:
            'Base currency. The OPEN commitment of the request follows; decided approvals are not run again. Audited.',
          params: idParamsSchema,
          body: ticketEstimateSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { estimatedCost } = parseInput(ticketEstimateSchema, request.body);
      await commitments.setEstimate(id, estimatedCost, auditActor(request));
      return reply.status(204).send();
    },
  );

  const base = '/api/v1/expenses';
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List expenses',
          description: 'Newest expense date first, at most 1000.',
          query: expenseListQuerySchema,
          responses: { 200: { description: 'Expenses', schema: z.array(expenseSchema) } },
        }),
      },
    },
    (request) => expenses.list(parseInput(expenseListQuerySchema, request.query)),
  );
  app.get(
    `${base}/export`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Export expenses (CSV or XLSX)',
          description: 'The expense list with the same filters, as a CSV or XLSX file.',
          query: expenseExportQuery,
          responses: { 200: { description: 'CSV or XLSX file' } },
        }),
      },
    },
    async (request, reply) => {
      const { format, ...query } = parseInput(expenseExportQuery, request.query);
      return sendTable(reply, 'expenses', await expenses.exportRows(query), format);
    },
  );
  app.post(
    base,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Record an expense',
          description:
            'Posting period defaults to the period of `expenseDate`. `budgetLineId` must be a line of the active plan of that year with the same category and cost centre. Empty `currency` = base currency (rate 1). Same vendor + invoice number as a not-void expense: 409 `expense_duplicate`.',
          body: expenseCreateSchema,
          responses: {
            201: { description: 'Created', schema: z.object({ id: z.string() }) },
          },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(expenseCreateSchema, request.body);
      return reply.status(201).send(await expenses.create(input, auditActor(request)));
    },
  );
  app.get(
    '/api/v1/expense-settings',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Budget settings for the expense form',
          description: 'Base currency, fiscal year start month, VAT and WHT rate lists.',
          responses: { 200: { description: 'Settings', schema: expenseSettingsSchema } },
        }),
      },
    },
    () => expenses.formSettings(),
  );
  app.get(
    '/api/v1/expense-budget-lines',
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Budget lines an expense can use',
          description:
            'Lines of the active plan of `fiscalYear` for the category and cost centre, with current budget, recorded actuals and what is left.',
          query: expenseLineQuerySchema,
          responses: {
            200: { description: 'Lines', schema: z.array(expenseLineOptionSchema) },
          },
        }),
      },
    },
    (request) => expenses.lineOptions(parseInput(expenseLineQuerySchema, request.query)),
  );
  app.post(
    `${base}/import`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Import expenses (CSV or XLSX)',
          description:
            '`mapping` names, for each column, the header in the file. Required: `expenseDate` (yyyy-mm-dd or dd/mm/yyyy), `description`, `category` (code or name), `department` (cost centre, code or name), `amountNet`. Optional: `vendor` (name or tax ID; kept as text when unknown), `invoiceNo`, `poNo`, `vatAmount`, `whtAmount`, `currency`, `fxRate`. Rows with the same vendor + invoice number as a recorded expense or an earlier row are skipped. The budget line is set when exactly one line of the active plan fits. `dryRun` (default true) checks only; nothing is saved while any row has an error.',
          body: expenseImportRequestSchema,
          responses: {
            200: { description: 'Import plan or result', schema: expenseImportResultSchema },
          },
        }),
      },
    },
    async (request) =>
      expenses.importExpenses(
        parseInput(expenseImportRequestSchema, request.body),
        auditActor(request),
      ),
  );
  app.get(
    `${base}/:id`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Get an expense with its attachments',
          params: idParamsSchema,
          responses: { 200: { description: 'Expense', schema: expenseDetailSchema } },
        }),
      },
    },
    (request) => expenses.get(parseInput(idParamsSchema, request.params).id),
  );
  app.put(
    `${base}/:id`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Change an expense',
          description: 'Not when VOID (409 `expense_status`). `attachmentIds` adds files.',
          params: idParamsSchema,
          body: expenseUpdateSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await expenses.update(id, parseInput(expenseUpdateSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );
  app.post(
    `${base}/:id/record`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Record a draft expense',
          description: 'DRAFT only (409 `expense_status`).',
          params: idParamsSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      await expenses.confirm(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.post(
    `${base}/:id/void`,
    {
      config: {
        access: MANAGE,
        docs: doc({
          summary: 'Void an expense',
          description: 'Expenses are never deleted. Already void: 409 `expense_status`.',
          params: idParamsSchema,
          body: expenseVoidSchema,
          responses: done,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { reason } = parseInput(expenseVoidSchema, request.body);
      await expenses.void(id, reason, auditActor(request));
      return reply.status(204).send();
    },
  );
}
