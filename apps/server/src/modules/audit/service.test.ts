import { describe, expect, it } from 'vitest';
import { MASKED, maskSecrets } from './service.ts';

describe('maskSecrets', () => {
  it('masks secret-looking keys at any depth, keeps the rest', () => {
    expect(
      maskSecrets({
        host: 'smtp.example.com',
        password: 'hunter2',
        nested: { clientSecret: 'abc', apiKey: 'k', list: [{ token: 't', ok: 1 }] },
        empty: { password: null },
        secret: false,
      }),
    ).toEqual({
      host: 'smtp.example.com',
      password: MASKED,
      nested: { clientSecret: MASKED, apiKey: MASKED, list: [{ token: MASKED, ok: 1 }] },
      empty: { password: null },
      secret: false,
    });
  });
});
