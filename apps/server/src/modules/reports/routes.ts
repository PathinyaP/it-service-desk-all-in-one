import {
  dashboardQuerySchema,
  dashboardSchema,
  performanceQuerySchema,
  performanceRowSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { sendTable } from '../../core/table-export.ts';
import { parseInput } from '../../core/validation.ts';
import { principalOf, type RouteAccess } from '../rbac/guard.ts';
import type { ReportService } from './service.ts';

const READ: RouteAccess = { anyOf: ['report.read.team', 'report.read.all'] };
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['reports'], ...docs });

export function registerReportRoutes(app: FastifyInstance, reports: ReportService): void {
  app.get(
    '/api/v1/dashboard',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Dashboard',
          description:
            'Open tickets by status, priority, team and age; created vs resolved per day; SLA met %; CSAT average; top categories, over the last `days` (7, 30, 90). `report.read.all` covers the whole desk, `report.read.team` your teams; `teamId` narrows to one team. `budget` (IT budget used %) only with a budget permission.',
          query: dashboardQuerySchema,
          responses: { 200: { description: 'Dashboard', schema: dashboardSchema } },
        }),
      },
    },
    async (request) =>
      reports.dashboard(
        parseInput(dashboardQuerySchema, request.query),
        await principalOf(request),
      ),
  );

  app.get(
    '/api/v1/reports/performance',
    {
      config: {
        access: READ,
        docs: doc({
          summary: 'Agent and team performance',
          description:
            'Per agent (assignee) or team: tickets resolved in the last `days`, average first response and resolution time (wall-clock minutes from creation). `format=csv|xlsx` downloads the table and needs `report.export`.',
          query: performanceQuerySchema,
          responses: {
            200: { description: 'Rows', schema: z.array(performanceRowSchema) },
          },
        }),
      },
    },
    async (request, reply) => {
      const query = parseInput(performanceQuerySchema, request.query);
      const rows = await reports.performance(query, await principalOf(request));
      if (query.format === 'json') return rows;
      return sendTable(
        reply,
        `performance-${query.groupBy}`,
        reports.performanceTable(rows),
        query.format,
      );
    },
  );
}
