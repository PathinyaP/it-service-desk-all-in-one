import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './env.ts';

const secret = 'x'.repeat(40);

describe('loadConfig', () => {
  it('applies defaults', () => {
    const config = loadConfig({ APP_SECRET: secret });
    expect(config.DATABASE_PROVIDER).toBe('sqlite');
    expect(config.PORT).toBe(8080);
    expect(config.LOG_LEVEL).toBe('info');
  });

  it('coerces PORT from string', () => {
    expect(loadConfig({ APP_SECRET: secret, PORT: '3000' }).PORT).toBe(3000);
  });

  it('rejects a short APP_SECRET without echoing it', () => {
    const short = 'tooshort-secret-value';
    try {
      loadConfig({ APP_SECRET: short });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as Error).message).toContain('APP_SECRET');
      expect((error as Error).message).not.toContain(short);
    }
  });

  it('rejects an unsupported database provider', () => {
    expect(() => loadConfig({ APP_SECRET: secret, DATABASE_PROVIDER: 'mysql' })).toThrow(
      ConfigError,
    );
  });

  it('reads trusted proxies as a list; none by default; refuses anything but addresses', () => {
    expect(loadConfig({ APP_SECRET: secret }).TRUSTED_PROXIES).toEqual([]);
    expect(
      loadConfig({ APP_SECRET: secret, TRUSTED_PROXIES: '127.0.0.1, 172.16.0.0/12' })
        .TRUSTED_PROXIES,
    ).toEqual(['127.0.0.1', '172.16.0.0/12']);
    expect(() => loadConfig({ APP_SECRET: secret, TRUSTED_PROXIES: 'true' })).toThrow(ConfigError);
  });

  it('returns a frozen object', () => {
    expect(Object.isFrozen(loadConfig({ APP_SECRET: secret }))).toBe(true);
  });
});
