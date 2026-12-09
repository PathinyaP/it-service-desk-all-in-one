import {
  costCategoryInputSchema,
  costCategorySchema,
  idParamsSchema,
  vendorInputSchema,
  vendorSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { BudgetService } from './service.ts';

const BUDGET_READERS = ['budget.read', 'budget.manage', 'expense.read', 'expense.manage'] as const;
/** Catalogue admins pick the cost category of an item (budget check). */
const CATEGORY_READ: RouteAccess = { anyOf: [...BUDGET_READERS, 'settings.servicedesk.write'] };
const CATEGORY_WRITE: RouteAccess = 'budget.manage';
/** Asset editors pick the vendor of an asset. */
const VENDOR_READ: RouteAccess = { anyOf: [...BUDGET_READERS, 'asset.write'] };
const VENDOR_WRITE: RouteAccess = 'expense.manage';
const created = { description: 'Created', schema: z.object({ id: z.string() }) };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['budget'], ...docs });

export function registerBudgetRoutes(app: FastifyInstance, budget: BudgetService): void {
  // --- cost categories ---
  const categories = '/api/v1/cost-categories';
  app.get(
    categories,
    {
      config: {
        access: CATEGORY_READ,
        docs: doc({
          summary: 'List cost categories',
          description: 'Ordered by `sortOrder`, then name. Inactive ones are included.',
          responses: {
            200: { description: 'Cost categories', schema: z.array(costCategorySchema) },
          },
        }),
      },
    },
    () => budget.listCategories(),
  );
  app.post(
    categories,
    {
      config: {
        access: CATEGORY_WRITE,
        docs: doc({
          summary: 'Create a cost category',
          description:
            '`code` is unique (409 `name_taken`). `parentId` must be a top category (one level).',
          body: costCategoryInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(costCategoryInputSchema, request.body);
      return reply.status(201).send(await budget.createCategory(input, auditActor(request)));
    },
  );
  app.put(
    `${categories}/:id`,
    {
      config: {
        access: CATEGORY_WRITE,
        docs: doc({
          summary: 'Change a cost category',
          params: idParamsSchema,
          body: costCategoryInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(costCategoryInputSchema, request.body);
      await budget.updateCategory(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    `${categories}/:id`,
    {
      config: {
        access: CATEGORY_WRITE,
        docs: doc({
          summary: 'Delete a cost category',
          description: '409 `in_use` while it has sub-categories.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await budget.deleteCategory(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  // --- vendors ---
  const vendors = '/api/v1/vendors';
  app.get(
    vendors,
    {
      config: {
        access: VENDOR_READ,
        docs: doc({
          summary: 'List vendors',
          description: 'Inactive ones are included.',
          responses: { 200: { description: 'Vendors', schema: z.array(vendorSchema) } },
        }),
      },
    },
    () => budget.listVendors(),
  );
  app.post(
    vendors,
    {
      config: {
        access: VENDOR_WRITE,
        docs: doc({
          summary: 'Create a vendor',
          description: 'Name must be unique (409 `name_taken`).',
          body: vendorInputSchema,
          responses: { 201: created },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(vendorInputSchema, request.body);
      return reply.status(201).send(await budget.createVendor(input, auditActor(request)));
    },
  );
  app.put(
    `${vendors}/:id`,
    {
      config: {
        access: VENDOR_WRITE,
        docs: doc({
          summary: 'Change a vendor',
          params: idParamsSchema,
          body: vendorInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(vendorInputSchema, request.body);
      await budget.updateVendor(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );
  app.delete(
    `${vendors}/:id`,
    {
      config: {
        access: VENDOR_WRITE,
        docs: doc({
          summary: 'Delete a vendor',
          description: '409 `in_use` while assets point at it; set it inactive instead.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await budget.deleteVendor(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
