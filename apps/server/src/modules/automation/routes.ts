import {
  automationRuleInputSchema,
  automationRuleSchema,
  automationRunQuerySchema,
  automationRunSchema,
  idParamsSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { AutomationAdmin } from './admin.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['automation'], ...docs });
const READ = 'settings.read' as const;
const WRITE = 'settings.automation.write' as const;
const rules = '/api/v1/automation-rules';

export function registerAutomationRoutes(app: FastifyInstance, admin: AutomationAdmin): void {
  app.get(
    rules,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Automation rules',
          responses: {
            200: { description: 'In run order', schema: z.array(automationRuleSchema) },
          },
        }),
      },
    },
    () => admin.rules(),
  );

  app.post(
    rules,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create an automation rule',
          description:
            'When the trigger fires and the conditions match, the actions (at most 10) run on the ' +
            'ticket. `cron` (five fields, organisation time zone) only with the `schedule` trigger.',
          body: automationRuleInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(automationRuleInputSchema, request.body);
      return reply.status(201).send(await admin.create(input, auditActor(request)));
    },
  );

  app.put(
    `${rules}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an automation rule',
          params: idParamsSchema,
          body: automationRuleInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(automationRuleInputSchema, request.body);
      await admin.update(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${rules}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete an automation rule',
          description: 'Its run log stays.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await admin.remove(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/v1/automation-runs',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Automation run log',
          description: 'The latest 200 runs, newest first; one log line per action.',
          query: automationRunQuerySchema,
          responses: { 200: { description: 'List', schema: z.array(automationRunSchema) } },
        }),
      },
    },
    (request) => admin.runs(parseInput(automationRunQuerySchema, request.query)),
  );
}
