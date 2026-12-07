import { priorityMatrixSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { PriorityService } from './priority.ts';

const matrixResponse = { description: 'Matrix', schema: priorityMatrixSchema };

export function registerSlaRoutes(app: FastifyInstance, priorities: PriorityService): void {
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
}
