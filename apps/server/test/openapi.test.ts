// OpenAPI spec and Swagger UI: every /api/v1 route is documented, access and security match the
// route config, and the docs are admin-only in production. The spec is kept in docs/api/openapi.json
// (file snapshot: `pnpm --filter @itdesk/server exec vitest run test/openapi.test.ts -u` updates it).
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { MissingRouteDocsError } from '../src/core/openapi/plugin.ts';
import { Actors, as } from './actors.ts';
import { testConfig } from './helpers.ts';

interface Operation {
  summary?: string;
  tags?: string[];
  security?: Record<string, string[]>[];
  'x-access'?: unknown;
  responses: Record<string, unknown>;
}
interface Spec {
  openapi: string;
  paths: Record<string, Record<string, Operation>>;
  components: { schemas: Record<string, unknown>; securitySchemes: Record<string, unknown> };
}

let seedDb: Database;
let app: FastifyInstance;
let spec: Spec;

function openDb() {
  return createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
}

function operations(): [string, string, Operation][] {
  return Object.entries(spec.paths).flatMap(([path, item]) =>
    Object.entries(item).map(([method, op]) => [path, method, op] as [string, string, Operation]),
  );
}

beforeAll(async () => {
  seedDb = await openDb();
  await seedDefaults(seedDb);
  app = await buildApp(testConfig(), { database: await openDb() });
  const res = await app.inject({ method: 'GET', url: '/api/docs/json' });
  expect(res.statusCode).toBe(200);
  spec = res.json<Spec>();
});

afterAll(async () => {
  await app.close();
  await seedDb.disconnect();
});

describe('OpenAPI spec', () => {
  it('is OpenAPI 3.1 with the problem schema and both security schemes', () => {
    expect(spec.openapi).toBe('3.1.0');
    expect(Object.keys(spec.components.securitySchemes).sort()).toEqual(['csrf', 'session']);
    expect(spec.components.schemas.Problem).toBeDefined();
  });

  it('documents every /api/v1 route and the health probes, nothing else', () => {
    const documented = operations().map(([path, method]) => `${method.toUpperCase()} ${path}`);
    expect(documented).toContain('POST /api/v1/auth/login');
    expect(documented).toContain('GET /api/v1/audit-log');
    expect(documented).toContain('PUT /api/v1/settings/{key}');
    expect(documented).toContain('GET /api/v1/files/{id}');
    expect(documented).toContain('GET /health');
    expect(documented.filter((op) => op.includes('/api/docs'))).toEqual([]);
    expect(documented.filter((op) => op.startsWith('HEAD '))).toEqual([]);

    // Every operation has what a reader needs.
    for (const [path, method, op] of operations()) {
      expect(op.summary, `${method} ${path}`).toBeTruthy();
      expect(op.tags?.length, `${method} ${path}`).toBeGreaterThan(0);
      expect(op.responses.default, `${method} ${path}`).toBeDefined();
    }
  });

  it('derives security from config.access and the CSRF rule', () => {
    const op = (path: string, method: string) => spec.paths[path]?.[method];
    expect(op('/api/v1/auth/login', 'post')?.security).toEqual([]);
    expect(op('/api/v1/auth/session', 'get')?.security).toEqual([{ session: [] }]);
    expect(op('/api/v1/settings/{key}', 'put')?.security).toEqual([{ session: [], csrf: [] }]);
    expect(op('/api/v1/audit-log', 'get')?.['x-access']).toBe('auditlog.read');
    expect(op('/health', 'get')?.security).toEqual([]);
  });

  it('describes requests and responses from the shared Zod schemas', () => {
    const login = spec.paths['/api/v1/auth/login']?.post as unknown as {
      requestBody: { content: Record<string, { schema: { properties: object } }> };
    };
    expect(
      Object.keys(login.requestBody.content['application/json']?.schema.properties ?? {}),
    ).toEqual(['email', 'password', 'rememberMe']);
    const audit = spec.paths['/api/v1/audit-log']?.get as unknown as {
      parameters: { name: string; in: string }[];
    };
    expect(audit.parameters.map((p) => p.name)).toContain('cursor');
    expect(audit.parameters.every((p) => p.in === 'query')).toBe(true);
  });

  it('matches docs/api/openapi.json (regenerate with -u when the API changes)', async () => {
    await expect(`${JSON.stringify(spec, null, 2)}\n`).toMatchFileSnapshot(
      '../../../docs/api/openapi.json',
    );
  });

  it('refuses an /api/v1 route without docs at startup', async () => {
    const fresh = await buildApp(testConfig(), { database: await openDb() });
    try {
      expect(() =>
        fresh.get('/api/v1/undocumented', { config: { access: 'public' } }, () => ({})),
      ).toThrow(MissingRouteDocsError);
    } finally {
      await fresh.close();
    }
  });
});

describe('Swagger UI', () => {
  it('serves the UI without calling out (no validator)', async () => {
    const page = await app.inject({ method: 'GET', url: '/api/docs/' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    const init = await app.inject({
      method: 'GET',
      url: '/api/docs/static/swagger-initializer.js',
    });
    expect(init.statusCode).toBe(200);
    expect(init.body).toContain('validatorUrl: null');
  });

  it('is admin-only (apitoken.manage) in production', async () => {
    const prod = await buildApp(testConfig({ NODE_ENV: 'production' }), {
      database: await openDb(),
      authRateLimits: { login: 10_000, reset: 10_000 },
    });
    try {
      const actors = new Actors(prod, seedDb);
      const admin = await actors.create(['apitoken.manage']);
      const agent = await actors.create(['ticket.read.all']);
      for (const url of ['/api/docs/', '/api/docs/json', '/api/docs/static/swagger-ui.css']) {
        expect((await prod.inject({ method: 'GET', url })).statusCode, url).toBe(401);
        expect((await prod.inject(as(agent, { method: 'GET', url }))).statusCode, url).toBe(403);
        expect((await prod.inject(as(admin, { method: 'GET', url }))).statusCode, url).toBe(200);
      }
    } finally {
      await prod.close();
    }
  });
});
