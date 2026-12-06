import { auditLogQuerySchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { parseInput } from '../../core/validation.ts';
import type { AuditService } from './service.ts';

export function registerAuditRoutes(app: FastifyInstance, audit: AuditService): void {
  app.get('/api/v1/audit-log', { config: { access: 'auditlog.read' } }, (request) =>
    audit.list(parseInput(auditLogQuerySchema, request.query)),
  );
}
