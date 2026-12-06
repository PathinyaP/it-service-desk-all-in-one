import {
  catalogueSchema,
  I18N_NAMESPACES,
  languageListSchema,
  type LanguageList,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { NotFoundError } from '../errors.ts';
import { parseInput } from '../validation.ts';
import type { I18nService } from './service.ts';

const bundleParams = z.object({
  locale: z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/),
  namespace: z.enum(I18N_NAMESPACES),
});

/** Browsers may reuse an answer for a minute; admin edits show up after that or on reload. */
const CACHE = 'public, max-age=60';

/**
 * Public UI text for the web app (docs/07-i18n.md): the language list for the switcher and one
 * namespace per request (`locales/<lang>/*.json` merged with admin-added `UiMessage` rows).
 */
export function registerI18nRoutes(
  app: FastifyInstance,
  i18n: I18nService,
  orgDefaultLocale: () => Promise<string>,
): void {
  app.get(
    '/api/v1/i18n/languages',
    {
      config: {
        access: 'public',
        docs: {
          summary: 'List languages',
          description:
            'Languages users may pick (English, languages shipped in `locales/`, and languages an admin enabled), and the organisation default. The web app hides its language switcher while there is only one.',
          tags: ['i18n'],
          responses: { 200: { description: 'Languages', schema: languageListSchema } },
        },
      },
    },
    async (_request, reply): Promise<LanguageList> => {
      void reply.header('cache-control', CACHE);
      return {
        languages: i18n.languages(),
        defaultLocale: i18n.resolve([], await orgDefaultLocale()),
      };
    },
  );

  app.get(
    '/api/v1/i18n/:locale/:namespace',
    {
      config: {
        access: 'public',
        docs: {
          summary: 'Get UI text',
          description:
            'One namespace of UI text in one language: nested objects of strings, i18next JSON v4. Admin-added text overrides the shipped files. Keys not translated are left out; clients fall back to English (`en`). 404 `not_found` for a language that is not available.',
          tags: ['i18n'],
          params: bundleParams,
          responses: { 200: { description: 'UI text', schema: catalogueSchema } },
        },
      },
    },
    async (request, reply) => {
      const { locale, namespace } = parseInput(bundleParams, request.params);
      const code = i18n.available().find((c) => c.toLowerCase() === locale.toLowerCase());
      if (!code) throw new NotFoundError('Language not available');
      void reply.header('cache-control', CACHE);
      return i18n.bundle(code, namespace);
    },
  );
}
