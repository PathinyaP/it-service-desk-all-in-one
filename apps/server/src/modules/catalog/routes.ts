import { categoryInputSchema, categorySchema, idParamsSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { CategoryService } from './service.ts';

/** Everyone who raises or works tickets picks categories. */
const READ: RouteAccess = {
  anyOf: [
    'ticket.create',
    'ticket.read.team',
    'ticket.read.all',
    'settings.read',
    'settings.servicedesk.write',
  ],
};
const WRITE: RouteAccess = 'settings.servicedesk.write';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['servicedesk'], ...docs });
const base = '/api/v1/categories';

export function registerCatalogRoutes(app: FastifyInstance, categories: CategoryService): void {
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List ticket categories',
          description: 'Tree order (parents first) with `depth` 1–3; inactive ones included.',
          responses: { 200: { description: 'Categories', schema: z.array(categorySchema) } },
        }),
      },
    },
    () => categories.list(),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a category',
          description:
            'Name unique among siblings (409 `name_taken`); at most 3 levels (400 `category_too_deep`).',
          body: categoryInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(categoryInputSchema, request.body);
      return reply.status(201).send(await categories.create(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a category',
          params: idParamsSchema,
          body: categoryInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await categories.update(
        id,
        parseInput(categoryInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a category',
          description: '409 `in_use` while sub-categories or tickets use it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await categories.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
