import {
  idParamsSchema,
  kbArticleDetailSchema,
  kbArticleInputSchema,
  kbArticleSummarySchema,
  kbCategoryInputSchema,
  kbCategorySchema,
  kbFeedbackInputSchema,
  kbFromTicketSchema,
  kbListQuerySchema,
  kbReadArticleSchema,
  kbReadQuerySchema,
  kbReadSummarySchema,
  kbStatusChangeSchema,
  kbTranslationInputSchema,
  kbVersionSchema,
  localeParamsSchema,
  localeQuerySchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import { principalOf, type RouteAccess } from '../rbac/guard.ts';
import type { KbService } from './service.ts';

/** Writers, publishers and internal readers (auditors) see every article. */
const MANAGE_READ: RouteAccess = { anyOf: ['kb.write', 'kb.publish', 'kb.read.internal'] };
const WRITE: RouteAccess = { anyOf: ['kb.write', 'kb.publish'] };
const PUBLISH: RouteAccess = 'kb.publish';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['kb'], ...docs });
const created = { 201: { description: 'Created', schema: z.object({ id: z.string() }) } };
const saved = { 204: { description: 'Saved' } } as const;

export function registerKbRoutes(app: FastifyInstance, kb: KbService): void {
  registerCategories(app, kb);
  registerArticles(app, kb);
  registerReading(app, kb);
}

function registerCategories(app: FastifyInstance, kb: KbService): void {
  const base = '/api/v1/kb-categories';
  app.get(
    base,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'List knowledge base categories',
          responses: { 200: { description: 'Categories', schema: z.array(kbCategorySchema) } },
        }),
      },
    },
    () => kb.listCategories(),
  );

  app.post(
    base,
    {
      config: {
        access: PUBLISH,
        docs: doc({
          summary: 'Create a category',
          description: 'Name unique (409 `name_taken`).',
          body: kbCategoryInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(kbCategoryInputSchema, request.body);
      return reply.status(201).send(await kb.createCategory(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: PUBLISH,
        docs: doc({
          summary: 'Change a category',
          params: idParamsSchema,
          body: kbCategoryInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(kbCategoryInputSchema, request.body);
      await kb.updateCategory(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: PUBLISH,
        docs: doc({
          summary: 'Delete a category',
          description: '409 `in_use` while articles use it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await kb.deleteCategory(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerArticles(app: FastifyInstance, kb: KbService): void {
  const base = '/api/v1/kb-articles';
  app.get(
    base,
    {
      config: {
        access: MANAGE_READ,
        docs: doc({
          summary: 'List articles (all statuses)',
          description: 'Newest change first; `search` matches title and body. First 500.',
          query: kbListQuerySchema,
          responses: { 200: { description: 'Articles', schema: z.array(kbArticleSummarySchema) } },
        }),
      },
    },
    (request) => kb.list(parseInput(kbListQuerySchema, request.query)),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a draft article',
          description:
            'Starts as DRAFT, version 1. `locale` (default: the default language) must be ' +
            'available (400 `unknown_reference`). Body HTML is sanitised.',
          body: kbArticleInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(kbArticleInputSchema, request.body);
      return reply.status(201).send(await kb.create(input, await principalOf(request)));
    },
  );

  app.post(
    `${base}/from-ticket`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a draft from a resolved ticket',
          description:
            'INTERNAL draft with the ticket title, description and resolution note. The ticket ' +
            'must be readable (else 404) and resolved or closed (409 `ticket_not_resolved`).',
          body: kbFromTicketSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const { ticketId } = parseInput(kbFromTicketSchema, request.body);
      return reply.status(201).send(await kb.fromTicket(ticketId, await principalOf(request)));
    },
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: MANAGE_READ,
        docs: doc({
          summary: 'An article with its translations',
          params: idParamsSchema,
          responses: { 200: { description: 'Article', schema: kbArticleDetailSchema } },
        }),
      },
    },
    (request) => kb.get(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an article',
          description:
            'A new title or body adds a version. Published or archived articles need ' +
            '`kb.publish` (403).',
          params: idParamsSchema,
          body: kbArticleInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(kbArticleInputSchema, request.body);
      await kb.update(id, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/status`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Move an article in the status flow',
          description:
            'Writers move between DRAFT and REVIEW; publishing, archiving and anything else ' +
            'need `kb.publish` (403).',
          params: idParamsSchema,
          body: kbStatusChangeSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { status } = parseInput(kbStatusChangeSchema, request.body);
      await kb.setStatus(id, status, await principalOf(request), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: PUBLISH,
        docs: doc({
          summary: 'Delete an article',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await kb.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    `${base}/:id/versions`,
    {
      config: {
        access: MANAGE_READ,
        docs: doc({
          summary: 'Version history of an article',
          description: 'All languages, newest first.',
          params: idParamsSchema,
          responses: { 200: { description: 'Versions', schema: z.array(kbVersionSchema) } },
        }),
      },
    },
    (request) => kb.versions(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Save a translation',
          description:
            'An available language other than the base one (400 `unknown_reference`). Same ' +
            'status rules as the article; readers see PUBLISHED translations only.',
          params: localeParamsSchema,
          body: kbTranslationInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      const input = parseInput(kbTranslationInputSchema, request.body);
      await kb.saveTranslation(id, locale, input, await principalOf(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id/translations/:locale`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Remove a translation',
          description: 'A published one needs `kb.publish` (403).',
          params: localeParamsSchema,
          responses: { 204: { description: 'Removed' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, locale } = parseInput(localeParamsSchema, request.params);
      await kb.deleteTranslation(id, locale, await principalOf(request));
      return reply.status(204).send();
    },
  );
}

function registerReading(app: FastifyInstance, kb: KbService): void {
  app.get(
    '/api/v1/kb',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Search published articles',
          description:
            'PUBLIC articles, plus INTERNAL ones with `kb.read.internal`. `search` matches ' +
            'every language; results in `locale` where translated come first. Most viewed ' +
            'first; also used for suggestions while reporting a problem (`limit=3`).',
          query: kbReadQuerySchema,
          responses: { 200: { description: 'Articles', schema: z.array(kbReadSummarySchema) } },
        }),
      },
    },
    async (request) =>
      kb.read(parseInput(kbReadQuerySchema, request.query), await principalOf(request)),
  );

  app.get(
    '/api/v1/kb/:id',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Read an article',
          description:
            'In `locale` when a published translation exists, else the base language. Counts a ' +
            'view. 404 unless published and of the reader’s audience.',
          params: idParamsSchema,
          query: localeQuerySchema,
          responses: { 200: { description: 'Article', schema: kbReadArticleSchema } },
        }),
      },
    },
    async (request) =>
      kb.readOne(
        parseInput(idParamsSchema, request.params).id,
        parseInput(localeQuerySchema, request.query).locale,
        await principalOf(request),
      ),
  );

  app.post(
    '/api/v1/kb/:id/feedback',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Was this article helpful?',
          description: 'One vote per user; a new vote replaces the old one.',
          params: idParamsSchema,
          body: kbFeedbackInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { helpful } = parseInput(kbFeedbackInputSchema, request.body);
      await kb.feedback(id, helpful, await principalOf(request));
      return reply.status(204).send();
    },
  );
}
