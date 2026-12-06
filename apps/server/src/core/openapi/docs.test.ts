import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeAccess, jsonSchemaOf, operationSchemaOf, securityOf } from './docs.ts';

describe('describeAccess', () => {
  it('names the rule in plain words', () => {
    expect(describeAccess(undefined)).toMatch(/^public/);
    expect(describeAccess('public')).toMatch(/^public/);
    expect(describeAccess('session')).toMatch(/MFA/);
    expect(describeAccess('authenticated')).toMatch(/signed in/);
    expect(describeAccess('auditlog.read')).toBe('permission `auditlog.read`.');
    expect(describeAccess({ anyOf: ['settings.read', 'settings.write'] })).toBe(
      'any of the permissions `settings.read`, `settings.write`.',
    );
  });
});

describe('securityOf', () => {
  it('asks nothing of public routes', () => {
    expect(securityOf('public', 'POST', false)).toEqual([]);
    expect(securityOf(undefined, 'GET', undefined)).toEqual([]);
  });

  it('needs the session cookie, plus the CSRF header on unsafe methods', () => {
    expect(securityOf('authenticated', 'GET', undefined)).toEqual([{ session: [] }]);
    expect(securityOf('authenticated', 'delete', undefined)).toEqual([{ session: [], csrf: [] }]);
    expect(securityOf('session', 'POST', false)).toEqual([{ session: [] }]);
  });
});

describe('jsonSchemaOf', () => {
  it('drops the $schema marker and keeps input defaults optional', () => {
    const schema = z.object({ limit: z.number().default(50), name: z.string() });
    const input = jsonSchemaOf(schema, 'input');
    expect(input.$schema).toBeUndefined();
    expect(input.required).toEqual(['name']);
    expect(jsonSchemaOf(schema, 'output').required).toEqual(['limit', 'name']);
  });

  it('does not fail on types JSON Schema cannot express', () => {
    expect(() => jsonSchemaOf(z.object({ at: z.date() }), 'input')).not.toThrow();
  });
});

describe('operationSchemaOf', () => {
  const base = {
    summary: 'Do it',
    tags: ['files'] as const,
    responses: {
      200: { description: 'OK', schema: z.object({ id: z.string() }) },
      204: { description: 'Empty' },
      206: { description: 'File', binary: true },
    },
  };

  it('adds the access line, security and x-access', () => {
    const op = operationSchemaOf({
      method: 'POST',
      docs: { ...base, description: 'Notes.' },
      access: 'auditlog.read',
      csrf: undefined,
    });
    expect(op.description).toBe('Notes.\n\n**Access:** permission `auditlog.read`.');
    expect(op.security).toEqual([{ session: [], csrf: [] }]);
    expect(op['x-access']).toBe('auditlog.read');
  });

  it('maps JSON, empty and binary responses', () => {
    const op = operationSchemaOf({ method: 'GET', docs: base, access: 'public', csrf: undefined });
    const response = op.response as Record<string, Record<string, unknown>>;
    expect(response['200']?.type).toBe('object');
    expect(response['200']?.['x-response-description']).toBe('OK');
    expect(response['204']).toEqual({ type: 'null', description: 'Empty' });
    expect(response['206']?.content).toBeDefined();
  });

  it('describes a multipart upload instead of a JSON body', () => {
    const op = operationSchemaOf({
      method: 'POST',
      docs: { ...base, upload: { field: 'file' } },
      access: 'authenticated',
      csrf: undefined,
    });
    expect(op.consumes).toEqual(['multipart/form-data']);
    expect(op.body).toMatchObject({ required: ['file'] });
  });
});
