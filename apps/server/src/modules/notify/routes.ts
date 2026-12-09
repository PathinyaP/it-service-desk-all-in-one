import {
  deliveryLogEntrySchema,
  deliveryLogQuerySchema,
  idParamsSchema,
  inAppListQuerySchema,
  inAppListSchema,
  notificationPreviewInputSchema,
  notificationPreviewSchema,
  notificationRuleInputSchema,
  notificationRuleSchema,
  notificationTemplateInputSchema,
  notificationTemplateKeySchema,
  notificationTemplateSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor, requireAuth } from '../identity/routes.ts';
import type { NotifyAdmin } from './admin.ts';
import type { NotifyService } from './service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['notifications'], ...docs });
const READ = 'settings.read' as const;
const WRITE = 'settings.templates.write' as const;
const rules = '/api/v1/notification-rules';
const templates = '/api/v1/notification-templates';
const templateKey = `${templates}/:event/:channel/:locale`;
const inbox = '/api/v1/notifications';
/** Comment line every 25 s so proxies keep the connection open. */
const HEARTBEAT_MS = 25_000;
const PLACEHOLDERS =
  'Placeholders such as `{{ticket.number}}` (list per event in the web admin); values are escaped. ' +
  'Email bodies are sanitised HTML; in-app bodies are plain text.';

export function registerNotifyRoutes(
  app: FastifyInstance,
  notify: NotifyService,
  admin: NotifyAdmin,
): void {
  registerInbox(app, notify);

  app.get(
    rules,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Notification rules',
          responses: { 200: { description: 'List', schema: z.array(notificationRuleSchema) } },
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
          summary: 'Create a notification rule',
          description:
            'Who (recipient type, or one user for `USER`) hears about an event, on which channel.',
          body: notificationRuleInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(notificationRuleInputSchema, request.body);
      return reply.status(201).send(await admin.createRule(input, auditActor(request)));
    },
  );

  app.put(
    `${rules}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a notification rule',
          params: idParamsSchema,
          body: notificationRuleInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(notificationRuleInputSchema, request.body);
      await admin.updateRule(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${rules}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a notification rule',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await admin.deleteRule(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.get(
    templates,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Notification templates',
          description: 'Every event × channel × language with the text in use (saved or built-in).',
          responses: {
            200: { description: 'List', schema: z.array(notificationTemplateSchema) },
          },
        }),
      },
    },
    () => admin.templateList(),
  );

  app.put(
    templateKey,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Save a notification template',
          description: PLACEHOLDERS,
          params: notificationTemplateKeySchema,
          body: notificationTemplateInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const key = parseInput(notificationTemplateKeySchema, request.params);
      const input = parseInput(notificationTemplateInputSchema, request.body);
      await admin.saveTemplate(key, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    templateKey,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Reset a notification template to the built-in text',
          params: notificationTemplateKeySchema,
          responses: { 204: { description: 'Reset' }, 404: { description: 'Not customised' } },
        }),
      },
    },
    async (request, reply) => {
      const key = parseInput(notificationTemplateKeySchema, request.params);
      await admin.resetTemplate(key, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${templates}/preview`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Preview a notification template with sample values',
          description: `${PLACEHOLDERS} Email previews return the full HTML message.`,
          body: notificationPreviewInputSchema,
          responses: { 200: { description: 'Rendered', schema: notificationPreviewSchema } },
        }),
      },
    },
    async (request) => {
      const input = parseInput(notificationPreviewInputSchema, request.body);
      return admin.preview(input, requireAuth(request).user.displayName);
    },
  );

  app.get(
    '/api/v1/notification-deliveries',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Notification delivery log',
          description:
            'Newest 200 deliveries (in-app and email), filtered by status, channel or event.',
          query: deliveryLogQuerySchema,
          responses: { 200: { description: 'List', schema: z.array(deliveryLogEntrySchema) } },
        }),
      },
    },
    (request) => admin.deliveries(parseInput(deliveryLogQuerySchema, request.query)),
  );
}

/** The bell: my in-app notifications, read marks, live push. */
function registerInbox(app: FastifyInstance, notify: NotifyService): void {
  app.get(
    inbox,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'My in-app notifications',
          description: 'Newest 50 and the unread count.',
          query: inAppListQuerySchema,
          responses: { 200: { description: 'List', schema: inAppListSchema } },
        }),
      },
    },
    (request) => {
      const { unreadOnly } = parseInput(inAppListQuerySchema, request.query);
      return notify.list(requireAuth(request).user.id, unreadOnly ?? false);
    },
  );

  app.post(
    `${inbox}/:id/read`,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Mark one notification read',
          params: idParamsSchema,
          responses: { 204: { description: 'Read' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await notify.markRead(requireAuth(request).user.id, id);
      return reply.status(204).send();
    },
  );

  app.post(
    `${inbox}/read-all`,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Mark all my notifications read',
          responses: { 204: { description: 'Read' } },
        }),
      },
    },
    async (request, reply) => {
      await notify.markAllRead(requireAuth(request).user.id);
      return reply.status(204).send();
    },
  );

  // Open streams, ended when the server stops (else close() waits for every browser).
  const open = new Set<() => void>();
  app.addHook('preClose', (done) => {
    for (const end of open) end();
    done();
  });

  app.get(
    `${inbox}/live`,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'New in-app notifications (SSE)',
          description:
            '`text/event-stream` of `notification` events with `{ id }`; refetch the list.',
          responses: { 200: { description: 'Event stream' } },
        }),
      },
    },
    (request, reply) => {
      const userId = requireAuth(request).user.id;
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      raw.write('retry: 5000\n\n');
      const unsubscribe = notify.listen(userId, (message) => {
        raw.write(`event: notification\ndata: ${JSON.stringify(message)}\n\n`);
      });
      const heartbeat = setInterval(() => raw.write(': ping\n\n'), HEARTBEAT_MS);
      const close = () => {
        clearInterval(heartbeat);
        unsubscribe();
        open.delete(end);
      };
      const end = () => {
        close();
        raw.end();
      };
      open.add(end);
      request.raw.on('close', close);
    },
  );
}
