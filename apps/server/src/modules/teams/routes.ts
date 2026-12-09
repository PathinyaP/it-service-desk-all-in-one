import {
  idParamsSchema,
  teamsTestResultSchema,
  teamsWebhookInputSchema,
  teamsWebhookListSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { I18nService } from '../../core/i18n/service.ts';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { TeamsWebhooks } from './service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['teams'], ...docs });
const READ = 'settings.read' as const;
const WRITE = 'settings.channels.write' as const;
const path = '/api/v1/teams-webhooks';
const URL_NOTE =
  'The Workflows webhook URL (https) is stored encrypted and never returned; leave `url` empty on ' +
  'update to keep the stored one.';

export function registerTeamsRoutes(
  app: FastifyInstance,
  webhooks: TeamsWebhooks,
  i18n: I18nService,
  settings: SettingsService,
  appBaseUrl: string,
): void {
  app.get(
    path,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Teams webhooks',
          responses: { 200: { description: 'List', schema: teamsWebhookListSchema } },
        }),
      },
    },
    async () => ({ items: await webhooks.list() }),
  );

  app.post(
    path,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Add a Teams webhook',
          description: URL_NOTE,
          body: teamsWebhookInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(teamsWebhookInputSchema, request.body);
      return reply.status(201).send(await webhooks.create(input, auditActor(request)));
    },
  );

  app.put(
    `${path}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a Teams webhook',
          description: URL_NOTE,
          params: idParamsSchema,
          body: teamsWebhookInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(teamsWebhookInputSchema, request.body);
      await webhooks.update(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${path}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a Teams webhook',
          description: 'Rules that post to it stop posting (their deliveries are logged SKIPPED).',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await webhooks.remove(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${path}/:id/test`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Post a test card',
          description: 'Posts at once (no queue); the answer says what Teams replied.',
          params: idParamsSchema,
          responses: { 200: { description: 'Result', schema: teamsTestResultSchema } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const locale = await settings.get('general.defaultLocale');
      const orgName = await settings.get('general.orgName');
      return webhooks.test(id, {
        title: i18n.t(locale, 'email:teams.test.title', { org: orgName }),
        text: i18n.t(locale, 'email:teams.test.text'),
        facts: [],
        url: appBaseUrl,
        openLabel: i18n.t(locale, 'email:teams.open'),
      });
    },
  );
}
