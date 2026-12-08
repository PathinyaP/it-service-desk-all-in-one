import {
  businessCalendarSchema,
  calendarInputSchema,
  holidayInputSchema,
  holidayParamsSchema,
  idParamsSchema,
  priorityMatrixSchema,
  slaPolicyInputSchema,
  slaPolicyOrderSchema,
  slaPolicySchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { RouteAccess } from '../rbac/guard.ts';
import type { CalendarService } from './calendars.ts';
import type { PolicyService } from './policies.ts';
import type { PriorityService } from './priority.ts';

const matrixResponse = { description: 'Matrix', schema: priorityMatrixSchema };

export function registerSlaRoutes(
  app: FastifyInstance,
  priorities: PriorityService,
  calendars: CalendarService,
  policies: PolicyService,
): void {
  app.get(
    '/api/v1/priority-matrix',
    {
      config: {
        // Agents see it when they change impact or urgency.
        access: {
          anyOf: [
            'settings.read',
            'settings.servicedesk.write',
            'ticket.update.team',
            'ticket.update.all',
          ],
        },
        docs: {
          summary: 'Get the priority matrix',
          description: 'Nine cells: impact × urgency → priority.',
          tags: ['servicedesk'],
          responses: { 200: matrixResponse },
        },
      },
    },
    () => priorities.matrix(),
  );

  app.put(
    '/api/v1/priority-matrix',
    {
      config: {
        access: 'settings.servicedesk.write',
        docs: {
          summary: 'Change the priority matrix',
          description: 'Cells left out keep their value. Existing tickets keep their priority.',
          tags: ['servicedesk'],
          body: priorityMatrixSchema,
          responses: { 200: matrixResponse },
        },
      },
    },
    (request) =>
      priorities.setMatrix(parseInput(priorityMatrixSchema, request.body), auditActor(request)),
  );

  registerCalendarRoutes(app, calendars);
  registerPolicyRoutes(app, policies);
}

const READ: RouteAccess = { anyOf: ['settings.read', 'settings.sla.write'] };
const WRITE: RouteAccess = 'settings.sla.write';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['sla'], ...docs });
const base = '/api/v1/business-calendars';
const created = { 201: { description: 'Created', schema: z.object({ id: z.string() }) } };

function registerCalendarRoutes(app: FastifyInstance, calendars: CalendarService): void {
  app.get(
    base,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List business calendars',
          description: 'Working hours per weekday, time zone and holidays (date order).',
          responses: { 200: { description: 'Calendars', schema: z.array(businessCalendarSchema) } },
        }),
      },
    },
    () => calendars.list(),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create a business calendar',
          description: 'Name must be unique (409 `name_taken`).',
          body: calendarInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(calendarInputSchema, request.body);
      return reply.status(201).send(await calendars.create(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change a business calendar',
          description:
            'The default stays until another calendar becomes the default (409 `calendar_default_required`).',
          params: idParamsSchema,
          body: calendarInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await calendars.update(
        id,
        parseInput(calendarInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete a business calendar',
          description:
            '409 `calendar_default_required` for the default; 409 `in_use` while SLA policies or locations use it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await calendars.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/holidays`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Add a holiday',
          description: 'One holiday per date (409 `holiday_exists`).',
          params: idParamsSchema,
          body: holidayInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(holidayInputSchema, request.body);
      return reply.status(201).send(await calendars.addHoliday(id, input, auditActor(request)));
    },
  );

  app.delete(
    `${base}/:id/holidays/:holidayId`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Remove a holiday',
          params: holidayParamsSchema,
          responses: { 204: { description: 'Removed' } },
        }),
      },
    },
    async (request, reply) => {
      const { id, holidayId } = parseInput(holidayParamsSchema, request.params);
      await calendars.deleteHoliday(id, holidayId, auditActor(request));
      return reply.status(204).send();
    },
  );
}

const policies = '/api/v1/sla-policies';

function registerPolicyRoutes(app: FastifyInstance, service: PolicyService): void {
  app.get(
    policies,
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'List SLA policies',
          description: 'Evaluation order: the first active policy whose conditions match wins.',
          responses: { 200: { description: 'Policies', schema: z.array(slaPolicySchema) } },
        }),
      },
    },
    () => service.list(),
  );

  app.post(
    policies,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create an SLA policy',
          description:
            'Added last. 409 `name_taken`; 400 `unknown_reference` for a missing calendar or team.',
          body: slaPolicyInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(slaPolicyInputSchema, request.body);
      return reply.status(201).send(await service.create(input, auditActor(request)));
    },
  );

  app.put(
    `${policies}/order`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Reorder SLA policies',
          description: 'All policy ids in the wanted evaluation order.',
          body: slaPolicyOrderSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { ids } = parseInput(slaPolicyOrderSchema, request.body);
      await service.reorder(ids, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.put(
    `${policies}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an SLA policy',
          description: 'Running clocks keep their targets until their ticket changes priority.',
          params: idParamsSchema,
          body: slaPolicyInputSchema,
          responses: { 204: { description: 'Saved' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await service.update(id, parseInput(slaPolicyInputSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );

  app.delete(
    `${policies}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Delete an SLA policy',
          description: 'Clocks it started stay as they are.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await service.delete(id, auditActor(request));
      return reply.status(204).send();
    },
  );
}
