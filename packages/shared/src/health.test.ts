import { describe, expect, it } from 'vitest';
import { databaseProviderSchema } from './database.ts';
import { healthResponseSchema, readyResponseSchema } from './health.ts';

describe('shared schemas', () => {
  it('accepts a valid health response', () => {
    expect(
      healthResponseSchema.parse({ status: 'ok', version: '0.0.0', uptimeSeconds: 1 }),
    ).toEqual({ status: 'ok', version: '0.0.0', uptimeSeconds: 1 });
  });

  it('rejects an unknown readiness status', () => {
    expect(readyResponseSchema.safeParse({ status: 'maybe', checks: {} }).success).toBe(false);
  });

  it('only allows the three supported databases', () => {
    expect(databaseProviderSchema.safeParse('sqlserver').success).toBe(true);
    expect(databaseProviderSchema.safeParse('mysql').success).toBe(false);
  });
});
