import {
  approvalChainInputSchema,
  approvalChainSchema,
  approvalDecisionSchema,
  approvalDetailSchema,
  approvalLinkParamsSchema,
  approvalListQuerySchema,
  approvalSchema,
  idParamsSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor, requireAuth } from '../identity/routes.ts';
import { principalOf, type RouteAccess } from '../rbac/guard.ts';
import type { ApprovalService } from './service.ts';

const ADMIN_READ: RouteAccess = { anyOf: ['settings.read', 'settings.servicedesk.write'] };
const WRITE: RouteAccess = 'settings.servicedesk.write';
// Approvers are whoever a chain names (a manager, a team member), so no extra permission:
// every approval route checks that the row belongs to the caller.
const APPROVER: RouteAccess = 'authenticated';
const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['approvals'], ...docs });
const saved = { 204: { description: 'Saved' } } as const;
const decision = {
  description:
    '`comment` is required to reject. 409 `approval_decided` when already decided or no longer needed.',
  body: approvalDecisionSchema,
  responses: saved,
};

export function registerApprovalRoutes(app: FastifyInstance, approvals: ApprovalService): void {
  registerChains(app, approvals);
  registerApprovals(app, approvals);
}

function registerChains(app: FastifyInstance, approvals: ApprovalService): void {
  const base = '/api/v1/approval-chains';
  app.get(
    base,
    {
      config: {
        access: ADMIN_READ,
        docs: doc({
          summary: 'List approval chains with their steps',
          responses: { 200: { description: 'Chains', schema: z.array(approvalChainSchema) } },
        }),
      },
    },
    () => approvals.listChains(),
  );

  app.post(
    base,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Create an approval chain',
          description:
            'Steps in order: `USER` (approverRef = user id), `TEAM` (team id; `rule` ANY or ALL members), `REQUESTER_MANAGER` (no ref; falls back to setting `approvals.fallbackApproverId`).',
          body: approvalChainInputSchema,
          responses: { 201: { description: 'Created', schema: z.object({ id: z.string() }) } },
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(approvalChainInputSchema, request.body);
      return reply.status(201).send(await approvals.createChain(input, auditActor(request)));
    },
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: WRITE,
        docs: doc({
          summary: 'Change an approval chain',
          description:
            'Requests already waiting keep their current step; new steps apply after it.',
          params: idParamsSchema,
          body: approvalChainInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await approvals.updateChain(
        id,
        parseInput(approvalChainInputSchema, request.body),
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
          summary: 'Delete an approval chain',
          description: '409 `in_use` while catalogue items use it.',
          params: idParamsSchema,
          responses: { 204: { description: 'Deleted' } },
        }),
      },
    },
    async (request, reply) => {
      await approvals.deleteChain(
        parseInput(idParamsSchema, request.params).id,
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );
}

function registerApprovals(app: FastifyInstance, approvals: ApprovalService): void {
  const me = (request: Parameters<typeof requireAuth>[0]) => requireAuth(request).user.id;

  app.get(
    '/api/v1/approvals',
    {
      config: {
        access: APPROVER,
        docs: doc({
          summary: 'My approvals',
          description: 'Approvals assigned to the caller, newest first; filter by `status`.',
          query: approvalListQuerySchema,
          responses: { 200: { description: 'Approvals', schema: z.array(approvalSchema) } },
        }),
      },
    },
    (request) =>
      approvals.listMine(me(request), parseInput(approvalListQuerySchema, request.query).status),
  );

  app.get(
    '/api/v1/approvals/:id',
    {
      config: {
        access: APPROVER,
        docs: doc({
          summary: 'One of my approvals with the request it is about',
          description: '404 for approvals of other people.',
          params: idParamsSchema,
          responses: { 200: { description: 'Approval', schema: approvalDetailSchema } },
        }),
      },
    },
    (request) => approvals.getMine(parseInput(idParamsSchema, request.params).id, me(request)),
  );

  app.post(
    '/api/v1/approvals/:id/decision',
    {
      config: {
        access: APPROVER,
        docs: doc({ summary: 'Approve or reject (portal)', params: idParamsSchema, ...decision }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await approvals.decide(id, parseInput(approvalDecisionSchema, request.body), me(request));
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/v1/approval-links/:token',
    {
      config: {
        access: APPROVER,
        docs: doc({
          summary: 'Open an emailed approval link',
          description:
            'Needs normal sign-in (ADR-009); the token never creates a session. 400 `approval_link_invalid` for a bad or expired token, 403 when the signed-in user is not the approver.',
          params: approvalLinkParamsSchema,
          responses: { 200: { description: 'Approval', schema: approvalDetailSchema } },
        }),
      },
    },
    (request) =>
      approvals.getByLink(parseInput(approvalLinkParamsSchema, request.params).token, me(request)),
  );

  app.post(
    '/api/v1/approval-links/:token/decision',
    {
      config: {
        access: APPROVER,
        docs: doc({
          summary: 'Approve or reject from an emailed link',
          params: approvalLinkParamsSchema,
          ...decision,
        }),
      },
    },
    async (request, reply) => {
      const { token } = parseInput(approvalLinkParamsSchema, request.params);
      await approvals.decideByLink(
        token,
        parseInput(approvalDecisionSchema, request.body),
        me(request),
      );
      return reply.status(204).send();
    },
  );

  app.get(
    '/api/v1/tickets/:id/approvals',
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Approvals of a ticket',
          description: 'For anyone who can see the ticket (404 otherwise).',
          params: idParamsSchema,
          responses: { 200: { description: 'Approvals', schema: z.array(approvalSchema) } },
        }),
      },
    },
    async (request) =>
      approvals.ofTicket(parseInput(idParamsSchema, request.params).id, await principalOf(request)),
  );
}
