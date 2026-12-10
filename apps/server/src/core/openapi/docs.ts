import { z } from 'zod';
import type { RouteAccess } from '../../modules/rbac/guard.ts';

/**
 * Route documentation for the OpenAPI spec (`config.docs`). Every `/api/v1/` route must have it:
 * the app refuses to start otherwise (like `config.access`).
 *
 * The Zod schemas here only describe the API. Handlers still validate with `parseInput()`; route
 * `schema` (Fastify's own JSON Schema validation) is not used.
 */
export interface RouteDocs {
  /** One line, imperative, shown in the operation list ("Sign in"). */
  summary: string;
  /** Longer notes (Markdown). The access line is added automatically from `config.access`. */
  description?: string;
  tags: readonly ApiTag[];
  params?: z.ZodType;
  query?: z.ZodType;
  /** JSON request body. */
  body?: z.ZodType;
  /** `multipart/form-data` upload with one file in this field (instead of `body`). */
  upload?: { field: string };
  /** Success answers by status. Errors are added for every route (problem+json). */
  responses: Readonly<Record<number, ResponseDoc>>;
}

export interface ResponseDoc {
  description: string;
  /** JSON body; leave out for an empty answer (204, 202). */
  schema?: z.ZodType;
  /** The body is the file itself (download). */
  binary?: boolean;
}

/** Operation groups, in the order the docs show them. */
export const API_TAGS = {
  auth: 'Sign-in, sessions, MFA and passwords',
  setup: 'First-run setup wizard (no session)',
  profile: 'Your own profile and notification preferences',
  users: 'Users: directory, admin, CSV import',
  roles: 'Roles and permissions (admin)',
  org: 'Departments, locations and teams',
  tickets: 'Tickets: create, work, assign, status, merge and link',
  servicedesk: 'Service desk lists: statuses, categories, priority matrix (admin)',
  catalog: 'Service catalogue: services, items, forms (admin) and requests (portal)',
  approvals: 'Approvals: chains (admin), my approvals, emailed approve/reject links',
  sla: 'SLA: business calendars, holidays and policies (admin)',
  kb: 'Knowledge base: articles, translations, versions (writers) and reading (everyone)',
  assets: 'Assets: types with custom fields, assets, history, ticket links, CSV import/export',
  access: 'IT audit: system register, system roles, accounts and access grants',
  budget: 'IT budget: cost categories, vendors, plans, lines and transfers',
  notifications:
    'Notifications: in-app centre (everyone), rules, templates and delivery log (admin)',
  mail: 'Email channels (SMTP, IMAP, Microsoft Graph) and received mail (inbound queue)',
  teams: 'Microsoft Teams webhooks (Workflows) that notification rules post cards to',
  automation: 'Automation rules (trigger, conditions, actions) and their run log (admin)',
  reports: 'Dashboard and agent/team performance',
  settings: 'Settings registry (admin)',
  i18n: 'Languages and UI text for the web app (no session)',
  audit: 'Audit log (read only)',
  files: 'File upload and download',
  health: 'Liveness and readiness probes (no session)',
} as const;
export type ApiTag = keyof typeof API_TAGS;

declare module 'fastify' {
  interface FastifyContextConfig {
    docs?: RouteDocs;
  }
}

/** Names of the security schemes in `components.securitySchemes`. */
export const SECURITY_SCHEMES = {
  session: {
    type: 'apiKey',
    in: 'cookie',
    name: 'itdesk_session',
    description: 'Session cookie set by `POST /api/v1/auth/login`.',
  },
  csrf: {
    type: 'apiKey',
    in: 'header',
    name: 'x-csrf-token',
    description:
      '`csrfToken` from the session info; needed on POST/PUT/PATCH/DELETE with a session.',
  },
} as const;

export type JsonSchema = Record<string, unknown>;

/** JSON Schema 2020-12 (what OpenAPI 3.1 uses) of a Zod schema, without the `$schema` marker. */
export function jsonSchemaOf(schema: z.ZodType, io: 'input' | 'output'): JsonSchema {
  const json = z.toJSONSchema(schema, {
    target: 'draft-2020-12',
    io,
    // Dates, transforms etc. become "any" instead of failing the whole spec.
    unrepresentable: 'any',
  }) as JsonSchema;
  delete json.$schema;
  return json;
}

/** Plain-language access rule for the operation description. */
export function describeAccess(access: RouteAccess | undefined): string {
  if (access === undefined || access === 'public') return 'public, no session needed.';
  if (access === 'session') return 'any session, also one still finishing MFA sign-in.';
  if (access === 'authenticated') return 'signed in; acts on your own data.';
  if (typeof access === 'string') return `permission \`${access}\`.`;
  return `any of the permissions ${access.anyOf.map((p) => `\`${p}\``).join(', ')}.`;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/** Session cookie for every non-public route, plus the CSRF header on unsafe methods. */
export function securityOf(
  access: RouteAccess | undefined,
  method: string,
  csrf: boolean | undefined,
): Record<string, string[]>[] {
  if (access === undefined || access === 'public') return [];
  const needsCsrf = UNSAFE_METHODS.has(method.toUpperCase()) && csrf !== false;
  return [needsCsrf ? { session: [], csrf: [] } : { session: [] }];
}

const RESPONSE_DESCRIPTION = 'x-response-description';

function responseSchemaOf(response: ResponseDoc): JsonSchema {
  if (response.binary) {
    return {
      description: response.description,
      content: {
        'application/octet-stream': { schema: { type: 'string', format: 'binary' } },
      },
    };
  }
  if (!response.schema) return { type: 'null', description: response.description };
  return {
    ...jsonSchemaOf(response.schema, 'output'),
    [RESPONSE_DESCRIPTION]: response.description,
  };
}

export interface DocumentedRoute {
  method: string;
  docs: RouteDocs;
  access: RouteAccess | undefined;
  csrf: boolean | undefined;
}

/** The route `schema` @fastify/swagger turns into one OpenAPI operation. */
export function operationSchemaOf(route: DocumentedRoute): JsonSchema {
  const { docs, access } = route;
  const schema: JsonSchema = {
    summary: docs.summary,
    description: [docs.description, `**Access:** ${describeAccess(access)}`]
      .filter(Boolean)
      .join('\n\n'),
    tags: [...docs.tags],
    security: securityOf(access, route.method, route.csrf),
    'x-access': access ?? 'public',
    response: Object.fromEntries(
      Object.entries(docs.responses).map(([status, response]) => [
        status,
        responseSchemaOf(response),
      ]),
    ),
  };
  if (docs.params) schema.params = jsonSchemaOf(docs.params, 'input');
  if (docs.query) schema.querystring = jsonSchemaOf(docs.query, 'input');
  if (docs.body) schema.body = jsonSchemaOf(docs.body, 'input');
  if (docs.upload) {
    schema.consumes = ['multipart/form-data'];
    schema.body = {
      type: 'object',
      required: [docs.upload.field],
      properties: {
        [docs.upload.field]: { type: 'string', format: 'binary' },
      },
    };
  }
  return schema;
}
