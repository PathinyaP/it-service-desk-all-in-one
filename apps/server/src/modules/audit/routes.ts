import { auditLogPageSchema, auditLogQuerySchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { parseInput } from '../../core/validation.ts';
import type { AuditService } from './service.ts';

export function registerAuditRoutes(app: FastifyInstance, audit: AuditService): void {
  app.get(
    '/api/v1/audit-log',
    {
      config: {
        access: 'auditlog.read',
        docs: {
          summary: 'Search the audit log',
          description:
            'Newest first. Page with `nextCursor` → `cursor`. Secrets in details are masked.',
          tags: ['audit'],
          query: auditLogQuerySchema,
          responses: { 200: { description: 'One page', schema: auditLogPageSchema } },
        },
      },
    },
    (request) => audit.list(parseInput(auditLogQuerySchema, request.query)),
  );
}
