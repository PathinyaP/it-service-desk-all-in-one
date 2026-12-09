import {
  publicBrandingSchema,
  settingUpdateRequestSchema,
  settingViewSchema,
  settingWritePermission,
  type SettingKey,
  type SettingValue,
} from '@itdesk/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { principalOf } from '../../modules/rbac/guard.ts';
import { ForbiddenError } from '../errors.ts';
import { parseInput } from '../validation.ts';
import type { SettingsService } from './service.ts';

const keyParams = z.object({ key: z.string().min(1).max(450) });
const WRITE = {
  anyOf: [
    'settings.write',
    'settings.security.write',
    'settings.servicedesk.write',
    'settings.sla.write',
    'budget.manage',
    'settings.channels.write',
  ],
} as const;
const AREA_NOTE =
  "The key's area decides the permission: `general.*`/`branding.*` need `settings.write`, `security.*`/`uploads.*` need `settings.security.write`, `tickets.*` needs `settings.servicedesk.write`, `sla.*` needs `settings.sla.write`, `budget.*` needs `budget.manage`, `mail.*` needs `settings.channels.write`.";

/** Admin API for the settings registry. Secrets are write-only (masked in the list). */
export function registerSettingsRoutes(app: FastifyInstance, settings: SettingsService): void {
  /** The route allows any settings writer; the key's area decides which one is needed. */
  async function authorise(request: FastifyRequest, key: string): Promise<void> {
    const principal = await principalOf(request);
    if (!principal.has(settingWritePermission(key))) throw new ForbiddenError();
  }

  app.get(
    '/api/v1/branding',
    {
      config: {
        access: 'public',
        docs: {
          summary: 'Public branding',
          description:
            'Organisation name, brand colours and default language for the login page and portal. No sign-in needed.',
          tags: ['settings'],
          responses: { 200: { description: 'Branding', schema: publicBrandingSchema } },
        },
      },
    },
    async () => ({
      orgName: await settings.get('general.orgName'),
      primaryColor: await settings.get('branding.primaryColor'),
      accentColor: await settings.get('branding.accentColor'),
      defaultLocale: await settings.get('general.defaultLocale'),
    }),
  );

  app.get(
    '/api/v1/settings',
    {
      config: {
        access: { anyOf: ['settings.read', ...WRITE.anyOf] },
        docs: {
          summary: 'List settings',
          description:
            'Secrets are never returned: `value` is null and `isSet` says whether one is stored.',
          tags: ['settings'],
          responses: { 200: { description: 'All settings', schema: z.array(settingViewSchema) } },
        },
      },
    },
    () => settings.list(),
  );

  app.put(
    '/api/v1/settings/:key',
    {
      config: {
        access: WRITE,
        docs: {
          summary: 'Change a setting',
          description: `${AREA_NOTE} The value is checked against the key's schema (400 \`invalid_setting\`).`,
          tags: ['settings'],
          params: keyParams,
          body: settingUpdateRequestSchema,
          responses: { 204: { description: 'Saved' } },
        },
      },
    },
    async (request, reply) => {
      const { key } = parseInput(keyParams, request.params);
      await authorise(request, key);
      const { value } = parseInput(settingUpdateRequestSchema, request.body);
      // The service validates `value` against the key's schema (400 invalid_setting / unknown_setting).
      await settings.set(
        key as SettingKey,
        value as SettingValue<SettingKey>,
        request.auth?.user.id ?? null,
        request.ip,
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    '/api/v1/settings/:key',
    {
      config: {
        access: WRITE,
        docs: {
          summary: 'Reset a setting to its default',
          description: AREA_NOTE,
          tags: ['settings'],
          params: keyParams,
          responses: { 204: { description: 'Reset' } },
        },
      },
    },
    async (request, reply) => {
      const { key } = parseInput(keyParams, request.params);
      await authorise(request, key);
      await settings.reset(key as SettingKey, request.auth?.user.id ?? null, request.ip);
      return reply.status(204).send();
    },
  );
}
