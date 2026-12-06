import { join } from 'node:path';
import { createDatabase } from '@itdesk/db';
import { healthResponseSchema, readyResponseSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { testConfig } from './helpers.ts';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('health endpoints', () => {
  it('GET /health returns ok with version', async () => {
    app = await buildApp(testConfig());
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(healthResponseSchema.parse(res.json()).status).toBe('ok');
  });

  it('GET /ready is ok when all checks pass', async () => {
    app = await buildApp(testConfig());
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    const body = readyResponseSchema.parse(res.json());
    expect(body.checks.storage?.status).toBe('ok');
  });

  it('GET /ready returns 503 when a check fails', async () => {
    app = await buildApp(testConfig(), {
      readinessChecks: {
        database: () => Promise.reject(new Error('database unreachable')),
      },
    });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(503);
    const body = readyResponseSchema.parse(res.json());
    expect(body.status).toBe('fail');
    expect(body.checks.database).toEqual({ status: 'fail', detail: 'database unreachable' });
  });

  it('sets security headers', async () => {
    app = await buildApp(testConfig());
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
  });

  it('unknown API path returns RFC 9457 problem+json 404', async () => {
    app = await buildApp(testConfig());
    const res = await app.inject({ method: 'GET', url: '/api/v1/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.json()).toMatchObject({ status: 404, code: 'not_found' });
  });
});

describe('database readiness', () => {
  it('GET /ready pings the configured database', async () => {
    const config = testConfig();
    const dbUrl =
      config.DATABASE_PROVIDER === 'sqlite'
        ? `file:${join(config.FILE_STORAGE_PATH, '..', 'ready.db').replaceAll('\\', '/')}`
        : config.DATABASE_URL;
    const database = await createDatabase({ provider: config.DATABASE_PROVIDER, url: dbUrl });
    app = await buildApp(config, { database });
    const res = await app.inject({ method: 'GET', url: '/ready' });
    expect(res.statusCode).toBe(200);
    expect(readyResponseSchema.parse(res.json()).checks.database).toEqual({ status: 'ok' });
  });
});
