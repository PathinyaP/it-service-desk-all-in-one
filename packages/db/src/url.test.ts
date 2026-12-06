import { describe, expect, it } from 'vitest';
import { resolveDatabaseUrl, sqliteFilePath, urlMatchesProvider } from './url.ts';

describe('resolveDatabaseUrl', () => {
  it('makes relative SQLite paths absolute against the base dir', () => {
    expect(resolveDatabaseUrl('sqlite', 'file:./data/itdesk.db', '/srv/itdesk')).toMatch(
      /^file:.*\/srv\/itdesk\/data\/itdesk\.db$/,
    );
  });

  it('keeps absolute SQLite paths and :memory:', () => {
    expect(resolveDatabaseUrl('sqlite', 'file:/data/itdesk.db', '/srv')).toMatch(
      /^file:.*\/data\/itdesk\.db$/,
    );
    expect(resolveDatabaseUrl('sqlite', 'file::memory:', '/srv')).toBe('file::memory:');
  });

  it('leaves server URLs unchanged', () => {
    const pg = 'postgresql://u:p@localhost:5432/itdesk';
    expect(resolveDatabaseUrl('postgresql', pg, '/srv')).toBe(pg);
  });
});

describe('sqliteFilePath / urlMatchesProvider', () => {
  it('strips the scheme and query', () => {
    expect(sqliteFilePath('file:./x.db?connection_limit=1')).toBe('./x.db');
  });

  it('matches URL schemes to providers', () => {
    expect(urlMatchesProvider('sqlite', 'file:./x.db')).toBe(true);
    expect(urlMatchesProvider('sqlserver', 'sqlserver://localhost:1433;database=x')).toBe(true);
    expect(urlMatchesProvider('postgresql', 'postgres://localhost/x')).toBe(true);
    expect(urlMatchesProvider('postgresql', 'file:./x.db')).toBe(false);
  });
});
