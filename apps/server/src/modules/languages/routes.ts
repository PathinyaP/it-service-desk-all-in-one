import {
  adminLanguageListSchema,
  catalogueSchema,
  languageCodeParamsSchema,
  languageImportResultSchema,
  languageImportSchema,
  languageInputSchema,
  languageUpdateSchema,
  missingKeyListSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { LanguageAdmin } from './service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['i18n'], ...docs });
const READ = 'settings.read' as const;
const WRITE = 'settings.languages.write' as const;
const path = '/api/v1/languages';
const OWN_ONLY = 'Only languages added here; languages shipped in `locales/` answer 404.';

/** Admin → Languages (docs/07-i18n.md §3). */
export function registerLanguageRoutes(app: FastifyInstance, languages: LanguageAdmin): void {
  app.get(
    path,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Languages (admin)',
          description:
            'Shipped languages (`FILE`, read-only) and languages added here (`DB`), with translated and total English keys (plural forms count once).',
          responses: { 200: { description: 'List', schema: adminLanguageListSchema } },
        }),
      },
    },
    async () => ({ items: await languages.list() }),
  );

  app.post(
    path,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Add a language',
          description:
            'Starts from English: every key falls back to English until translated. Added turned off; 409 `language_exists` when the code is taken.',
          body: languageInputSchema,
          responses: { 204: { description: 'Added' } },
        }),
      },
    },
    async (request, reply) => {
      await languages.create(parseInput(languageInputSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${path}/:code`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a language',
          description: `Names, direction, on/off. The default language cannot be turned off (409 \`in_use\`). ${OWN_ONLY}`,
          params: languageCodeParamsSchema,
          body: languageUpdateSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      const input = parseInput(languageUpdateSchema, request.body);
      await languages.update(code, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${path}/:code`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a language',
          description: `Deletes it and all its UI text. Not the default language (409 \`in_use\`). ${OWN_ONLY}`,
          params: languageCodeParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      await languages.remove(code, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${path}/:code/default`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Make the organisation default',
          description:
            'Sets `general.defaultLocale`. The language must be shipped or turned on (400 `locale_unavailable`).',
          params: languageCodeParamsSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      await languages.makeDefault(code, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    `${path}/:code/export`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Export UI text as JSON',
          description:
            'One JSON file `{ "<namespace>": { …keys } }` with every namespace: the translation laid over English, ready to translate and import.',
          params: languageCodeParamsSchema,
          responses: { 200: { description: 'UI text', schema: catalogueSchema } },
        }),
      },
    },
    async (request, reply) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      const body = await languages.export(code);
      void reply.header('content-disposition', `attachment; filename="itdesk-${code}.json"`);
      return body;
    },
  );

  app.get(
    `${path}/:code/missing`,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Missing keys',
          description: 'English keys without a translation (shown in English to users).',
          params: languageCodeParamsSchema,
          responses: { 200: { description: 'Keys', schema: missingKeyListSchema } },
        }),
      },
    },
    async (request) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      return { items: await languages.missingKeys(code) };
    },
  );

  app.post(
    `${path}/:code/import`,
    {
      bodyLimit: 6 * 1024 * 1024,
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Import UI text (JSON or language-pack ZIP)',
          description: `\`JSON\`: the export format as text. \`ZIP\` (base64): \`<namespace>.json\` files like \`locales/en\`, at the root or in one folder; other files are ignored. Keys not in English and texts with different \`{{variables}}\` than English are listed and not stored; texts equal to English are not stored. 400 \`language_pack_invalid\` for a broken file. ${OWN_ONLY}`,
          params: languageCodeParamsSchema,
          body: languageImportSchema,
          responses: { 200: { description: 'Result', schema: languageImportResultSchema } },
        }),
      },
    },
    async (request) => {
      const { code } = parseInput(languageCodeParamsSchema, request.params);
      const input = parseInput(languageImportSchema, request.body);
      return languages.import(code, input, auditActor(request));
    },
  );
}
