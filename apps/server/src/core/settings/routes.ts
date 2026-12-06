import {
  settingUpdateRequestSchema,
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
const WRITE = { anyOf: ['settings.write', 'settings.security.write'] } as const;

/** Admin API for the settings registry. Secrets are write-only (masked in the list). */
export function registerSettingsRoutes(app: FastifyInstance, settings: SettingsService): void {
  /** The route allows any settings writer; the key's area decides which one is needed. */
  async function authorise(request: FastifyRequest, key: string): Promise<void> {
    const principal = await principalOf(request);
    if (!principal.has(settingWritePermission(key))) throw new ForbiddenError();
  }

  app.get(
    '/api/v1/settings',
    { config: { access: { anyOf: ['settings.read', ...WRITE.anyOf] } } },
    () => settings.list(),
  );

  app.put('/api/v1/settings/:key', { config: { access: WRITE } }, async (request, reply) => {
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
  });

  app.delete('/api/v1/settings/:key', { config: { access: WRITE } }, async (request, reply) => {
    const { key } = parseInput(keyParams, request.params);
    await authorise(request, key);
    await settings.reset(key as SettingKey, request.auth?.user.id ?? null, request.ip);
    return reply.status(204).send();
  });
}
