import {
  idParamsSchema,
  inboundListQuerySchema,
  inboundListSchema,
  mailChannelInputSchema,
  mailChannelListSchema,
  mailTestRequestSchema,
  mailTestResultSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { MailChannelAdmin } from './channels.ts';
import type { MailInbox } from './inbox.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['mail'], ...docs });
const READ = 'settings.read' as const;
const WRITE = 'settings.channels.write' as const;
/** Held mail is the desk's to sort out (docs/04-workflows.md §5: "inbound queue for agent review"). */
const TRIAGE = 'ticket.update.all' as const;
const channels = '/api/v1/mail-channels';
const inbound = '/api/v1/mail-inbound';
const SECRET_NOTE =
  'The secret (`password`, `clientSecret`) is stored encrypted and never returned; leave it ' +
  'empty on update to keep the stored one.';

export function registerMailRoutes(
  app: FastifyInstance,
  admin: MailChannelAdmin,
  inbox: MailInbox,
  settings: SettingsService,
): void {
  app.get(
    channels,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Email channels',
          responses: { 200: { description: 'List', schema: mailChannelListSchema } },
        }),
      },
    },
    async () => ({ items: await admin.list() }),
  );

  app.post(
    channels,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Add an email channel',
          description: `SMTP sends, IMAP receives, Microsoft Graph does either or both. ${SECRET_NOTE}`,
          body: mailChannelInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(mailChannelInputSchema, request.body);
      return reply.status(201).send(await admin.create(input, auditActor(request)));
    },
  );

  app.put(
    `${channels}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an email channel',
          description: SECRET_NOTE,
          params: idParamsSchema,
          body: mailChannelInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(mailChannelInputSchema, request.body);
      await admin.update(id, input, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${channels}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete an email channel',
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

  app.post(
    `${channels}/:id/test`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Test an email channel',
          description:
            'Signs in (and opens the folder of an incoming mailbox). With `to`, an outgoing ' +
            'channel also sends a test message at once. The answer says what the server replied.',
          params: idParamsSchema,
          body: mailTestRequestSchema,
          responses: { 200: { description: 'Result', schema: mailTestResultSchema } },
        }),
      },
    },
    async (request) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const { to } = parseInput(mailTestRequestSchema, request.body ?? {});
      return admin.test(id, to, await settings.get('general.orgName'));
    },
  );

  app.get(
    inbound,
    {
      config: {
        access: TRIAGE,
        docs: doc({
          summary: 'Received mail',
          description: 'Newest first (up to 500); filter `status=HELD` for the review queue.',
          query: inboundListQuerySchema,
          responses: { 200: { description: 'List', schema: inboundListSchema } },
        }),
      },
    },
    async (request) => {
      const { status } = parseInput(inboundListQuerySchema, request.query);
      return { items: await inbox.list(status) };
    },
  );

  app.post(
    `${inbound}/:id/accept`,
    {
      config: {
        access: TRIAGE,
        docs: doc({
          summary: 'Accept held mail',
          description:
            'Processes a HELD or FAILED message again; an unknown sender becomes a requester.',
          params: idParamsSchema,
          responses: { 204: { description: 'Processed (see its status)' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await inbox.accept(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${inbound}/:id/discard`,
    {
      config: {
        access: TRIAGE,
        docs: doc({
          summary: 'Discard held mail',
          params: idParamsSchema,
          responses: { 204: { description: 'Discarded' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await inbox.discard(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
