import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { problemDetailsSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import type { RouteAccess } from '../../modules/rbac/guard.ts';
import { PROBLEM_CONTENT_TYPE } from '../errors.ts';
import { API_TAGS, jsonSchemaOf, operationSchemaOf, SECURITY_SCHEMES } from './docs.ts';

/** Swagger UI; the spec itself is at `/api/docs/json` (and `/yaml`). */
export const API_DOCS_PREFIX = '/api/docs';

/** Who may open the API docs: anyone in development/test, admins only in production. */
export function apiDocsAccess(production: boolean): RouteAccess {
  return production ? 'apitoken.manage' : 'public';
}

export class MissingRouteDocsError extends Error {
  override readonly name = 'MissingRouteDocsError';
}

const DESCRIPTION = [
  'REST API of IT Desk. JSON in and out; errors are `application/problem+json` (RFC 9457) with',
  "a stable `code` and a `title` in the caller's language.",
  '',
  'Browser clients sign in with `POST /api/v1/auth/login` (session cookie) and send the',
  '`csrfToken` from the answer in the `x-csrf-token` header on every POST/PUT/PATCH/DELETE.',
].join('\n');

type Operation = { responses?: Record<string, unknown> };

/** Every operation can fail with problem+json; documented once as the `default` response. */
function addProblemResponses(paths: Record<string, Record<string, Operation> | undefined>): void {
  for (const item of Object.values(paths)) {
    for (const operation of Object.values(item ?? {})) {
      operation.responses ??= {};
      operation.responses.default ??= {
        description: 'Error (RFC 9457 problem+json)',
        content: {
          [PROBLEM_CONTENT_TYPE.split(';')[0] ?? '']: {
            schema: { $ref: '#/components/schemas/Problem' },
          },
        },
      };
    }
  }
}

/**
 * OpenAPI 3.1 from route `config.docs` (Zod). Register before any route: it collects routes as
 * they are added, and `/api/v1/` routes without docs make the app fail at startup.
 */
export async function registerOpenApi(app: FastifyInstance, version: string): Promise<void> {
  app.addHook('onRoute', (route) => {
    if (route.url.startsWith('/api/v1/') && route.config?.docs === undefined) {
      throw new MissingRouteDocsError(
        `Route ${String(route.method)} ${route.url} must declare config.docs`,
      );
    }
  });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'IT Desk API', version, description: DESCRIPTION },
      tags: Object.entries(API_TAGS).map(([name, description]) => ({ name, description })),
      components: {
        securitySchemes: SECURITY_SCHEMES,
        schemas: { Problem: jsonSchemaOf(problemDetailsSchema, 'output') },
      },
    },
    // Only documented routes; the SPA files, docs UI and HEAD twins stay out.
    transform: ({ route, url }) => {
      const docs = route.config?.docs;
      const methods = typeof route.method === 'string' ? [route.method] : route.method;
      if (!docs || methods.includes('HEAD')) return { schema: { hide: true }, url };
      return {
        schema: operationSchemaOf({
          method: methods[0] ?? 'GET',
          docs,
          access: route.config?.access,
          csrf: route.config?.csrf,
        }),
        url,
      };
    },
    transformObject: (document) => {
      if (!('openapiObject' in document)) return document.swaggerObject;
      const { openapiObject } = document;
      if (openapiObject.paths) addProblemResponses(openapiObject.paths as never);
      return openapiObject;
    },
  });
}

/**
 * Swagger UI at `/api/docs`. Register after the access guard; its routes get `apiDocsAccess` from
 * the guard's mount list. No calls leave the server (`validatorUrl` stays off).
 */
export async function registerApiDocsUi(app: FastifyInstance): Promise<void> {
  await app.register(swaggerUi, {
    routePrefix: API_DOCS_PREFIX,
    theme: { title: 'IT Desk API' },
    uiConfig: { docExpansion: 'list', deepLinking: true, tryItOutEnabled: false },
  });
}
