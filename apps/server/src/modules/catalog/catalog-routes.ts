import {
  catalogItemInputSchema,
  catalogItemSchema,
  catalogRequestSchema,
  contentTranslationInputSchema,
  contentTranslationSchema,
  idParamsSchema,
  itemTranslationInputSchema,
  itemTranslationSchema,
  localeParamsSchema,
  localeQuerySchema,
  catalogSystemSchema,
  peopleQuerySchema,
  personSchema,
  portalCatalogItemDetailSchema,
  portalCatalogSchema,
  serviceInputSchema,
  serviceSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import type { CatalogService } from './catalog.ts';

/** Agents and admins pick services on tickets; requesters see them through `/catalog`. */
const SERVICE_READ: RouteAccess = {
  anyOf: ['ticket.read.team', 'ticket.read.all', 'settings.read', 'settings.servicedesk.write'],
};
const ADMIN_READ: RouteAccess = { anyOf: ['settings.read', 'settings.servicedesk.write'] };
const WRITE: RouteAccess = 'settings.servicedesk.write';
const PORTAL: RouteAccess = 'ticket.create';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['catalog'], ...docs });
const created = { 201: { description: 'Created', schema: z.object({ id: z.string() }) } };
const saved = { 204: { description: 'Saved' } } as const;

export function registerServiceCatalogRoutes(app: FastifyInstance, catalog: CatalogService): void {
  registerServices(app, catalog);
  registerItems(app, catalog);
  registerPortal(app, catalog);
}

function registerServices(app: FastifyInstance, catalog: CatalogService): void {
  const base = '/api/v1/services';
  app.get(
    base,
    {
      config: {
        access: SERVICE_READ,
        docs: doc({
          summary: 'List services',
          description: 'Sort order, then name; inactive ones included.',
          responses: { 200: { description: 'Services', schema: z.array(serviceSchema) } },
        }),
      },
    },
    () => catalog.listServices(),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a service',
          description: 'Name unique (409 `name_taken`).',
          body: serviceInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(serviceInputSchema, request.body);
      return reply.status(201).send(await catalog.createService(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a service',
          params: idParamsSchema,
          body: serviceInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(serviceInputSchema, request.body);
      await catalog.updateService(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a service',
          description: '409 `in_use` while catalogue items or tickets use it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await catalog.deleteService(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    `${base}/:id/translations`,
    {
      config: {
        access: ADMIN_READ,
        docs: doc({
          summary: 'Translations of a service',
          params: idParamsSchema,
          responses: {
            200: { description: 'One per locale', schema: z.array(contentTranslationSchema) },
          },
        }),
      },
    },
    (request) => catalog.serviceTranslations(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Set the translation of a service',
          description: 'Locale must be an available language (400 `unknown_reference`).',
          params: localeParamsSchema,
          body: contentTranslationInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      const text = parseInput(contentTranslationInputSchema, request.body);
      await catalog.setServiceTranslation(id, locale, text, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Remove the translation of a service',
          params: localeParamsSchema,
          responses: { 204: { description: 'Removed' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      await catalog.deleteServiceTranslation(id, locale, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerItems(app: FastifyInstance, catalog: CatalogService): void {
  const base = '/api/v1/catalog-items';
  app.get(
    base,
    {
      config: {
        access: ADMIN_READ,
        docs: doc({
          summary: 'List catalogue items',
          description: 'With their forms; inactive ones included.',
          responses: { 200: { description: 'Items', schema: z.array(catalogItemSchema) } },
        }),
      },
    },
    () => catalog.listItems(),
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: ADMIN_READ,
        docs: doc({
          summary: 'Get a catalogue item',
          params: idParamsSchema,
          responses: { 200: { description: 'Item', schema: catalogItemSchema } },
        }),
      },
    },
    (request) => catalog.getItem(parseInput(idParamsSchema, request.params).id),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a catalogue item',
          description:
            'The form: unique field keys; a condition (`showIf`) may only use an earlier question.',
          body: catalogItemInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(catalogItemInputSchema, request.body);
      return reply.status(201).send(await catalog.createItem(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a catalogue item',
          params: idParamsSchema,
          body: catalogItemInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(catalogItemInputSchema, request.body);
      await catalog.updateItem(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a catalogue item',
          description: 'Tickets raised from it keep their answers.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await catalog.deleteItem(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    `${base}/:id/translations`,
    {
      config: {
        access: ADMIN_READ,
        docs: doc({
          summary: 'Translations of a catalogue item',
          params: idParamsSchema,
          responses: {
            200: { description: 'One per locale', schema: z.array(itemTranslationSchema) },
          },
        }),
      },
    },
    (request) => catalog.itemTranslations(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Set the translation of a catalogue item',
          description:
            'Name, description and form labels (field key → label, help, option labels). Locale ' +
            'must be an available language (400 `unknown_reference`).',
          params: localeParamsSchema,
          body: itemTranslationInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      const text = parseInput(itemTranslationInputSchema, request.body);
      await catalog.setItemTranslation(id, locale, text, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Remove the translation of a catalogue item',
          params: localeParamsSchema,
          responses: { 204: { description: 'Removed' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      await catalog.deleteItemTranslation(id, locale, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerPortal(app: FastifyInstance, catalog: CatalogService): void {
  app.get(
    '/api/v1/catalog',
    {
      config: {
        access: PORTAL,
        docs: doc({
          summary: 'The catalogue for the portal',
          description:
            'Active items grouped by active service; items without a service come last ' +
            '(`service: null`). Names in `locale` where translated.',
          query: localeQuerySchema,
          responses: { 200: { description: 'Catalogue', schema: portalCatalogSchema } },
        }),
      },
    },
    (request) => catalog.portalCatalog(parseInput(localeQuerySchema, request.query).locale),
  );

  app.get(
    '/api/v1/catalog/items/:id',
    {
      config: {
        access: PORTAL,
        docs: doc({
          summary: 'A catalogue item with its form',
          description: 'Labels in `locale` where translated; 404 when the item is not offered.',
          params: idParamsSchema,
          query: localeQuerySchema,
          responses: { 200: { description: 'Item', schema: portalCatalogItemDetailSchema } },
        }),
      },
    },
    (request) =>
      catalog.portalItem(
        parseInput(idParamsSchema, request.params).id,
        parseInput(localeQuerySchema, request.query).locale,
      ),
  );

  app.post(
    '/api/v1/catalog/items/:id/requests',
    {
      config: {
        access: PORTAL,
        docs: doc({
          summary: 'Request a catalogue item',
          description:
            'Answers by field key, checked against the form (400 `validation_error` with paths ' +
            '`answers.<key>`). User answers are user ids; file answers are pending upload ids. ' +
            "Raises a ticket of the item's type, routed to its team.",
          params: idParamsSchema,
          body: catalogRequestSchema,
          responses: {
            201: {
              description: 'Ticket raised',
              schema: z.object({ id: z.string(), number: z.string() }),
            },
          },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { answers } = parseInput(catalogRequestSchema, request.body);
      const ticket = await catalog.request(id, answers, await principalOf(request));
      return reply.status(201).send(ticket);
    },
  );

  app.get(
    '/api/v1/catalog/people',
    {
      config: {
        access: PORTAL,
        docs: doc({
          summary: 'Find people for a form question',
          description:
            'Active users by name or email (at least 2 characters); first 8, names only.',
          query: peopleQuerySchema,
          responses: { 200: { description: 'People', schema: z.array(personSchema) } },
        }),
      },
    },
    (request) => catalog.findPeople(parseInput(peopleQuerySchema, request.query).search),
  );

  app.get(
    '/api/v1/catalog/systems',
    {
      config: {
        access: PORTAL,
        docs: doc({
          summary: 'Systems and roles for a form question',
          description:
            'Active systems of the system register with their roles, names only (onboarding and offboarding forms).',
          responses: {
            200: { description: 'Systems', schema: z.array(catalogSystemSchema) },
          },
        }),
      },
    },
    () => catalog.systemChoices(),
  );
}
