import {
  accessReviewDecideSchema,
  accessReviewDetailSchema,
  accessReviewInputSchema,
  accessReviewItemSchema,
  accessReviewSummarySchema,
  accessAccountReportQuerySchema,
  accessAccountReportSchema,
  accessGrantInputSchema,
  accessGrantReportQuerySchema,
  accessGrantReportSchema,
  accessImportRequestSchema,
  accessImportResultSchema,
  accessLeaverReportQuerySchema,
  accessLeaverReportSchema,
  accessMatrixQuerySchema,
  accessMatrixSchema,
  accessRevokeInputSchema,
  idParamsSchema,
  leaverCheckSchema,
  systemAccountDetailSchema,
  systemAccountInputSchema,
  systemAccountListQuerySchema,
  systemAccountSummarySchema,
  systemDetailSchema,
  systemInputSchema,
  systemListQuerySchema,
  systemRoleInputSchema,
  systemSummarySchema,
  ticketAccessGrantSchema,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import { auditActor } from '../identity/routes.ts';
import type { AccessReports } from './reports.ts';
import type { AccessReviewService } from './reviews.ts';
import type { AccessService } from './service.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['access'], ...docs });
const created = { 201: { description: 'Created', schema: z.object({ id: z.string() }) } };
const saved = { 204: { description: 'Saved' } } as const;
const deleted = { 204: { description: 'Deleted' } } as const;

export function registerAccessRoutes(
  app: FastifyInstance,
  access: AccessService,
  reports: AccessReports,
  reviews: AccessReviewService,
): void {
  registerSystems(app, access);
  registerRoles(app, access);
  registerAccounts(app, access);
  registerGrants(app, access);
  registerReports(app, reports);
  registerReviews(app, reviews);
}

const REVIEW_READ = { anyOf: ['audit.review.manage', 'audit.reports.read'] } as const;

function registerReviews(app: FastifyInstance, reviews: AccessReviewService): void {
  const base = '/api/v1/access-reviews';
  const action = (
    path: string,
    summary: string,
    description: string,
    run: (id: string, request: Parameters<typeof auditActor>[0]) => Promise<void>,
  ) => {
    app.post(
      `${base}/:id/${path}`,
      {
        config: {
          access: 'audit.review.manage',
          docs: doc({ summary, description, params: idParamsSchema, responses: saved }),
        },
      },
      async (request, reply) => {
        const { id } = parseInput(idParamsSchema, request.params);
        await run(id, request);
        return reply.status(204).send();
      },
    );
  };
  app.get(
    base,
    {
      config: {
        access: REVIEW_READ,
        docs: doc({
          summary: 'List access review campaigns',
          description: 'Newest first, with progress totals.',
          responses: {
            200: { description: 'Campaigns', schema: z.array(accessReviewSummarySchema) },
          },
        }),
      },
    },
    () => reviews.list(),
  );
  app.post(
    base,
    {
      config: {
        access: 'audit.review.manage',
        docs: doc({
          summary: 'Create an access review campaign (draft)',
          description:
            "Scope: systems (empty = all active) and privileged only. Reviewer rule: system owner, user's manager or named; `reviewerId` is the named reviewer, or who reviews when the rule finds nobody active.",
          body: accessReviewInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const id = await reviews.create(
        parseInput(accessReviewInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(201).send({ id });
    },
  );
  app.get(
    `${base}/:id`,
    {
      config: {
        access: REVIEW_READ,
        docs: doc({
          summary: 'Access review campaign with its items',
          description: 'Items with reviewer, decision and follow-up ticket.',
          params: idParamsSchema,
          responses: { 200: { description: 'Campaign', schema: accessReviewDetailSchema } },
        }),
      },
    },
    (request) => reviews.get(parseInput(idParamsSchema, request.params).id),
  );
  app.put(
    `${base}/:id`,
    {
      config: {
        access: 'audit.review.manage',
        docs: doc({
          summary: 'Change a draft campaign',
          description: 'Only while DRAFT (409 `review_state`).',
          params: idParamsSchema,
          body: accessReviewInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      await reviews.update(
        parseInput(idParamsSchema, request.params).id,
        parseInput(accessReviewInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );
  action(
    'start',
    'Start a campaign',
    'Snapshots the active grants in scope into review items and opens the campaign. 409 `review_empty` when nothing is in scope, `review_no_reviewer` when some access has no active reviewer.',
    (id, request) => reviews.start(id, auditActor(request)),
  );
  action('cancel', 'Cancel a campaign', 'DRAFT or OPEN only.', (id, request) =>
    reviews.cancel(id, auditActor(request)),
  );
  action(
    'close',
    'Close a campaign',
    'Needs a final decision (not NOT_SURE) on every item and every follow-up ticket resolved, closed or cancelled (409 `review_open_items`).',
    (id, request) => reviews.close(id, auditActor(request)),
  );
  app.get(
    `${base}/:id/evidence`,
    {
      config: {
        access: REVIEW_READ,
        docs: doc({
          summary: 'Evidence pack (XLSX)',
          description:
            'Campaign sheet (scope, reviewers, dates, totals) and items sheet (decisions, timestamps, follow-up tickets and their completion).',
          params: idParamsSchema,
          responses: { 200: { description: 'XLSX file', binary: true } },
        }),
      },
    },
    async (request, reply) => {
      const file = await reviews.evidenceXlsx(parseInput(idParamsSchema, request.params).id);
      return reply
        .header('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .header('content-disposition', `attachment; filename="${file.name}"`)
        .send(file.data);
    },
  );
  app.get(
    '/api/v1/my-access-reviews',
    {
      config: {
        access: 'audit.review.decide',
        docs: doc({
          summary: 'My review items',
          description: 'Items assigned to you in open campaigns.',
          responses: { 200: { description: 'Items', schema: z.array(accessReviewItemSchema) } },
        }),
      },
    },
    (request) => reviews.mine(auditActor(request).id),
  );
  app.post(
    '/api/v1/access-review-decisions',
    {
      config: {
        access: 'audit.review.decide',
        docs: doc({
          summary: 'Decide review items',
          description:
            "Your own items in open campaigns. KEEP, REMOVE, MODIFY or NOT_SURE (only NOT_SURE can be decided again; 409 `review_decided`). REMOVE and MODIFY need a comment and raise one ticket per item for the system's technical team.",
          body: accessReviewDecideSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      await reviews.decide(parseInput(accessReviewDecideSchema, request.body), auditActor(request));
      return reply.status(204).send();
    },
  );
}

/** JSON, or the same rows as a CSV download with `format=csv`. */
function reportRoute<Q extends { format: 'json' | 'csv' }, R>(
  app: FastifyInstance,
  name: string,
  summary: string,
  description: string,
  query: z.ZodType<Q>,
  schema: z.ZodType<R>,
  build: (q: Q) => Promise<R>,
  csv: (report: R) => string,
): void {
  app.get(
    `/api/v1/access-reports/${name}`,
    {
      config: {
        access: 'audit.reports.read',
        docs: doc({
          summary,
          description: `${description} With \`format=csv\` the same rows come as a CSV file.`,
          query,
          responses: { 200: { description: 'Report', schema } },
        }),
      },
    },
    async (request, reply) => {
      const q = parseInput(query, request.query);
      const report = await build(q);
      if (q.format === 'json') return report;
      return reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="access-${name}.csv"`)
        .send(csv(report));
    },
  );
}

function registerReports(app: FastifyInstance, reports: AccessReports): void {
  reportRoute(
    app,
    'grants',
    'Access register: one row per grant',
    'Active grants (add `includeRevoked` for history) with account, user, role and the request and revoke tickets. Filter by user (user access profile), system, department, `privileged`, `withoutApproval` (no request ticket) and granted date range.',
    accessGrantReportQuerySchema,
    accessGrantReportSchema,
    (q) => reports.grants(q),
    (r) => reports.grantsCsv(r),
  );
  reportRoute(
    app,
    'matrix',
    'Access matrix: users by systems',
    "Active roles of each user's accounts per system. Accounts without a user are in the accounts report.",
    accessMatrixQuerySchema,
    accessMatrixSchema,
    (q) => reports.matrix(q),
    (r) => reports.matrixCsv(r),
  );
  reportRoute(
    app,
    'accounts',
    'Shared, service, vendor and test accounts',
    'Non-personal accounts with owner (and whether the owner is still active), expiry, last login and active roles.',
    accessAccountReportQuerySchema,
    accessAccountReportSchema,
    (q) => reports.accounts(q),
    (r) => reports.accountsCsv(r),
  );
  reportRoute(
    app,
    'leavers',
    'Leaver access removal timeliness',
    'Offboarding tickets (catalogue form with a person-leaving question) raised in the period, each grant the leaver had when the ticket was raised, when it was removed and the days taken from the request.',
    accessLeaverReportQuerySchema,
    accessLeaverReportSchema,
    (q) => reports.leavers(q),
    (r) => reports.leaversCsv(r),
  );
}

function registerSystems(app: FastifyInstance, access: AccessService): void {
  const base = '/api/v1/systems';
  app.get(
    base,
    {
      config: {
        access: 'audit.system.read',
        docs: doc({
          summary: 'List systems (system register)',
          description: '`search` matches name and code. First 500.',
          query: systemListQuerySchema,
          responses: { 200: { description: 'Systems', schema: z.array(systemSummarySchema) } },
        }),
      },
    },
    (request) => access.listSystems(parseInput(systemListQuerySchema, request.query)),
  );

  app.post(
    base,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Add a system',
          description: 'Code unique (409 `name_taken`).',
          body: systemInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(systemInputSchema, request.body);
      return reply.status(201).send(await access.createSystem(input, auditActor(request)));
    },
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: 'audit.system.read',
        docs: doc({
          summary: 'One system with its roles and change history',
          description:
            'History: the last 100 audit log rows about the system, its roles, accounts and grants.',
          params: idParamsSchema,
          responses: { 200: { description: 'System', schema: systemDetailSchema } },
        }),
      },
    },
    (request) => access.getSystem(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Change a system',
          params: idParamsSchema,
          body: systemInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await access.updateSystem(
        id,
        parseInput(systemInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Delete a system',
          description: '409 `in_use` while it has accounts; set the status to RETIRED instead.',
          params: idParamsSchema,
          responses: deleted,
        }),
      },
    },
    async (request, reply) => {
      await access.deleteSystem(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );

  app.post(
    `${base}/:id/roles`,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Add a role to a system',
          description: 'Name unique within the system (409 `name_taken`).',
          params: idParamsSchema,
          body: systemRoleInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      const input = parseInput(systemRoleInputSchema, request.body);
      return reply.status(201).send(await access.createRole(id, input, auditActor(request)));
    },
  );
}

function registerRoles(app: FastifyInstance, access: AccessService): void {
  const base = '/api/v1/system-roles/:id';
  app.put(
    base,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Change a system role',
          params: idParamsSchema,
          body: systemRoleInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await access.updateRole(
        id,
        parseInput(systemRoleInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    base,
    {
      config: {
        access: 'audit.system.write',
        docs: doc({
          summary: 'Delete a system role',
          description: '409 `in_use` while an account has it. Revoked grants keep their record.',
          params: idParamsSchema,
          responses: deleted,
        }),
      },
    },
    async (request, reply) => {
      await access.deleteRole(parseInput(idParamsSchema, request.params).id, auditActor(request));
      return reply.status(204).send();
    },
  );
}

function registerAccounts(app: FastifyInstance, access: AccessService): void {
  const base = '/api/v1/system-accounts';
  app.get(
    base,
    {
      config: {
        access: 'audit.access.read',
        docs: doc({
          summary: 'List system accounts',
          description:
            '`userId` matches the account user or owner. `search` matches the account name. First 500.',
          query: systemAccountListQuerySchema,
          responses: {
            200: { description: 'Accounts', schema: z.array(systemAccountSummarySchema) },
          },
        }),
      },
    },
    (request) => access.listAccounts(parseInput(systemAccountListQuerySchema, request.query)),
  );

  app.post(
    base,
    {
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Add an account on a system',
          description:
            'A PERSONAL account needs `userId`; other types need `ownerUserId`. Account name unique per system (409 `name_taken`).',
          body: systemAccountInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(systemAccountInputSchema, request.body);
      return reply.status(201).send(await access.createAccount(input, auditActor(request)));
    },
  );

  app.get(
    `${base}/:id`,
    {
      config: {
        access: 'audit.access.read',
        docs: doc({
          summary: 'One account with its grants (active and revoked)',
          params: idParamsSchema,
          responses: { 200: { description: 'Account', schema: systemAccountDetailSchema } },
        }),
      },
    },
    (request) => access.getAccount(parseInput(idParamsSchema, request.params).id),
  );

  app.put(
    `${base}/:id`,
    {
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Change an account',
          description: 'The system cannot change (400 `unknown_reference`).',
          params: idParamsSchema,
          body: systemAccountInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await access.updateAccount(
        id,
        parseInput(systemAccountInputSchema, request.body),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.delete(
    `${base}/:id`,
    {
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Delete an account',
          description:
            '409 `in_use` while it has active grants. For a real account set the status to REMOVED instead.',
          params: idParamsSchema,
          responses: deleted,
        }),
      },
    },
    async (request, reply) => {
      await access.deleteAccount(
        parseInput(idParamsSchema, request.params).id,
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );
}

function registerGrants(app: FastifyInstance, access: AccessService): void {
  app.post(
    '/api/v1/access-grants',
    {
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Grant a role to an account',
          description:
            'The role must belong to the account system (400 `unknown_reference`). 409 `grant_exists` while the account already has the role. `requestTicketId` is the approval evidence.',
          body: accessGrantInputSchema,
          responses: created,
        }),
      },
    },
    async (request, reply) => {
      const input = parseInput(accessGrantInputSchema, request.body);
      return reply.status(201).send(await access.grant(input, auditActor(request)));
    },
  );

  app.post(
    '/api/v1/access-grants/:id/revoke',
    {
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Revoke a grant',
          description: 'Grants are never deleted. 409 `grant_revoked` when already revoked.',
          params: idParamsSchema,
          body: accessRevokeInputSchema,
          responses: saved,
        }),
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParamsSchema, request.params);
      await access.revoke(
        id,
        parseInput(accessRevokeInputSchema, request.body ?? {}),
        auditActor(request),
      );
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/access-imports',
    {
      bodyLimit: 6 * 1024 * 1024,
      config: {
        access: 'audit.access.write',
        docs: doc({
          summary: 'Import and reconcile current access of a system',
          description:
            "The system's own user list as CSV text or XLSX (base64). Columns are mapped to `accountName` (required), `email`, `employeeId`, `roles`, `status`, `lastLogin`; without a mapping, common header names are used. Rows match register accounts by name; new accounts are created only for users found by email or employee ID. With `dryRun` false and no row issue, accounts are created or updated and missing roles granted (nothing is revoked). Findings: not in register, not in file, role not in file, orphan (inactive user), dormant.",
          body: accessImportRequestSchema,
          responses: {
            200: { description: 'Import plan or result', schema: accessImportResultSchema },
          },
        }),
      },
    },
    async (request) =>
      access.importAccess(parseInput(accessImportRequestSchema, request.body), auditActor(request)),
  );

  app.get(
    '/api/v1/tickets/:id/access-grants',
    {
      config: {
        access: 'audit.access.read',
        docs: doc({
          summary: 'Access given or removed under a ticket',
          description:
            'Grants whose request ticket or revoke ticket is this ticket (request and offboarding evidence), newest first.',
          params: idParamsSchema,
          responses: {
            200: { description: 'Grants', schema: z.array(ticketAccessGrantSchema) },
          },
        }),
      },
    },
    (request) => access.ticketGrants(parseInput(idParamsSchema, request.params).id),
  );

  app.get(
    '/api/v1/tickets/:id/leaver-check',
    {
      config: {
        access: 'audit.access.read',
        docs: doc({
          summary: 'Leaver check of an offboarding ticket',
          description:
            "For a ticket with a person-leaving answer: the person's active access grants and assigned assets. `leaver` is null for other tickets. With setting `access.leaverCheck` = BLOCK the ticket cannot be resolved or closed while any remain (409 `leaver_open_items`).",
          params: idParamsSchema,
          responses: { 200: { description: 'Leaver check', schema: leaverCheckSchema } },
        }),
      },
    },
    (request) => access.leaverCheck(parseInput(idParamsSchema, request.params).id),
  );
}
