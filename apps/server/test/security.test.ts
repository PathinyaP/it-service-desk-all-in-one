// Security profiles, admin IP allow-list, password re-check, virus-scan rule and headers.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import { matchingProfile, PROFILE_SETTING_KEYS, settingViewSchema } from '@itdesk/shared';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp, type AppServices } from '../src/app.ts';
import { ipAllowed } from '../src/modules/identity/admin-guard.ts';
import { Actors, as, multipart, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const PASSWORD = 'a long enough test passphrase';
let database: Database;
let app: FastifyInstance;
let services: AppServices;
let actors: Actors;

const call = (actor: Actor | null, options: InjectOptions) => app.inject(as(actor, options));
const session = (actor: Actor) => call(actor, { method: 'GET', url: '/api/v1/auth/session' });
const putSetting = (actor: Actor, key: string, value: unknown, remoteAddress = '127.0.0.1') =>
  call(actor, {
    method: 'PUT',
    url: `/api/v1/settings/${key}`,
    payload: { value },
    remoteAddress,
  });

/** Move a session's clock fields back, as if the time had passed. */
async function age(actor: Actor, minutes: number, field: 'createdAt' | 'lastSeenAt') {
  await database.client.session.updateMany({
    where: { userId: actor.id },
    data: { [field]: new Date(Date.now() - minutes * 60_000) },
  });
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  if (!app.services) throw new Error('no services');
  services = app.services;
  actors = new Actors(app, database);
});

afterEach(async () => {
  for (const key of [
    ...PROFILE_SETTING_KEYS,
    'security.admin.allowedIps',
    'uploads.clamavAddress',
  ] as const) {
    await services.settings.reset(key, null);
  }
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('security profile', () => {
  it('applies every Strict value and signs out staff without two-step sign-in', async () => {
    const admin = await actors.create(['settings.security.write']);
    const agent = await actors.create(['ticket.read.team']);
    const requester = await actors.create(['ticket.create']);
    const res = await call(admin, {
      method: 'PUT',
      url: '/api/v1/security-profile',
      payload: { profile: 'STRICT' },
    });
    expect(res.statusCode).toBe(204);

    const list = await services.settings.list();
    const value = (key: string) => list.find((s) => s.key === key)?.value;
    expect(matchingProfile(value)).toBe('STRICT');
    expect((await session(agent)).statusCode).toBe(401);
    expect((await session(requester)).statusCode).toBe(200);

    const login = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: agent.email, password: PASSWORD },
    });
    expect(login.json()).toMatchObject({ status: 'mfa_setup_required' });
  });

  it('needs the security permission', async () => {
    const other = await actors.create(['settings.write']);
    const res = await call(other, {
      method: 'PUT',
      url: '/api/v1/security-profile',
      payload: { profile: 'STRICT' },
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('idle timeout', () => {
  it('ends an idle staff session as soon as the limit is shortened; portal users keep theirs', async () => {
    const agent = await actors.create(['ticket.read.team']);
    const requester = await actors.create(['ticket.create']);
    await age(agent, 60, 'lastSeenAt');
    await age(requester, 60, 'lastSeenAt');
    await services.settings.set('security.session.agentIdleMinutes', 30, null);
    expect((await session(agent)).statusCode).toBe(401);
    expect((await session(requester)).statusCode).toBe(200);
  });

  it('"remember me" keeps portal users signed in, not staff', async () => {
    const remembered = async (permissions: string[]) => {
      const actor = await actors.create(permissions);
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/login',
        payload: { email: actor.email, password: PASSWORD, rememberMe: true },
      });
      return res.cookies[0]?.expires !== undefined;
    };
    expect(await remembered(['ticket.create'])).toBe(true);
    expect(await remembered(['ticket.read.team'])).toBe(false);
  });
});

describe('admin IP allow-list', () => {
  it('matches addresses, ranges and IPv4 in IPv6 form', () => {
    expect(ipAllowed('1.2.3.4', [])).toBe(true);
    expect(ipAllowed('10.1.2.3', ['10.0.0.0/8'])).toBe(true);
    expect(ipAllowed('::ffff:10.1.2.3', ['10.0.0.0/8'])).toBe(true);
    expect(ipAllowed('11.1.2.3', ['10.0.0.0/8', '::1'])).toBe(false);
    expect(ipAllowed('fd00::5', ['fd00::/8'])).toBe(true);
  });

  it('blocks admin APIs and the console from other addresses, and nothing else', async () => {
    const admin = await actors.create(['settings.security.write', 'user.manage', 'ticket.create']);
    expect(
      (await putSetting(admin, 'security.admin.allowedIps', ['10.0.0.0/8'])).json(),
    ).toMatchObject({ code: 'admin_ip_lockout' });
    expect((await putSetting(admin, 'security.admin.allowedIps', ['127.0.0.1'])).statusCode).toBe(
      204,
    );

    const from = (url: string, remoteAddress: string, headers = {}) =>
      call(admin, { method: 'GET', url, remoteAddress, headers });
    expect((await from('/api/v1/settings', '127.0.0.1')).statusCode).toBe(200);
    const blocked = await from('/api/v1/settings', '192.0.2.9');
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json()).toMatchObject({ code: 'admin_ip_blocked' });
    expect((await from('/admin/users', '192.0.2.9')).statusCode).toBe(403);
    expect((await from('/api/v1/auth/session', '192.0.2.9')).statusCode).toBe(200);
    // A client cannot claim another address when no proxy is trusted.
    const forged = await from('/api/v1/settings', '192.0.2.9', { 'x-forwarded-for': '127.0.0.1' });
    expect(forged.statusCode).toBe(403);
  });

  it('believes X-Forwarded-For only from a trusted proxy', async () => {
    const proxied = await buildApp(testConfig({ TRUSTED_PROXIES: '192.0.2.0/24' }));
    proxied.get('/ip', (request) => ({ ip: request.ip }));
    const ip = async (remoteAddress: string) =>
      (
        await proxied.inject({
          method: 'GET',
          url: '/ip',
          remoteAddress,
          headers: { 'x-forwarded-for': '203.0.113.7' },
        })
      ).json<{ ip: string }>().ip;
    expect(await ip('192.0.2.1')).toBe('203.0.113.7');
    expect(await ip('198.51.100.1')).toBe('198.51.100.1');
    await proxied.close();
  });
});

describe('password again for admin changes', () => {
  const confirm = (actor: Actor, password: string) =>
    call(actor, { method: 'POST', url: '/api/v1/auth/confirm', payload: { password } });

  it('asks after the window, accepts the password, and leaves reading alone', async () => {
    const admin = await actors.create(['settings.security.write']);
    await services.settings.set('security.session.adminReauthMinutes', 15, null);
    expect((await putSetting(admin, 'security.lockout.minutes', 20)).statusCode).toBe(204);
    await age(admin, 16, 'createdAt');

    const refused = await putSetting(admin, 'security.lockout.minutes', 25);
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toMatchObject({ code: 'reauth_required' });
    const read = await call(admin, { method: 'GET', url: '/api/v1/settings' });
    expect(z.array(settingViewSchema).parse(read.json()).length).toBeGreaterThan(0);

    expect((await confirm(admin, 'wrong')).statusCode).toBe(401);
    expect((await putSetting(admin, 'security.lockout.minutes', 25)).statusCode).toBe(403);
    expect((await confirm(admin, PASSWORD)).statusCode).toBe(204);
    expect((await putSetting(admin, 'security.lockout.minutes', 25)).statusCode).toBe(204);
  });

  it('wrong passwords lock the account and end the session', async () => {
    const admin = await actors.create(['settings.security.write']);
    await services.settings.set('security.lockout.maxFailures', 3, null);
    for (let i = 0; i < 3; i += 1) await confirm(admin, 'wrong');
    expect((await session(admin)).statusCode).toBe(401);
  });
});

describe('virus scan rule', () => {
  const upload = (actor: Actor) => {
    const body = multipart('note.txt', `hello ${newId()}`);
    return call(actor, {
      method: 'POST',
      url: '/api/v1/files',
      payload: body.payload,
      headers: body.headers,
    });
  };

  it('refuses uploads when a scan is required but none can run', async () => {
    const user = await actors.create([]);
    expect((await upload(user)).statusCode).toBe(201);
    await services.settings.set('uploads.requireScan', true, null);
    const missing = await upload(user);
    expect(missing.statusCode).toBe(503);
    expect(missing.json()).toMatchObject({ code: 'scan_unavailable' });
    // A scanner that is set but not reachable refuses too, required or not.
    await services.settings.set('uploads.requireScan', false, null);
    await services.settings.set('uploads.clamavAddress', '127.0.0.1:1', null);
    expect((await upload(user)).statusCode).toBe(503);
  });
});

describe('security headers', () => {
  const headers = async (baseUrl: string) => {
    const instance = await buildApp(testConfig({ APP_BASE_URL: baseUrl }));
    const res = await instance.inject({ method: 'GET', url: '/api/v1/nope' });
    await instance.close();
    return res.headers;
  };

  it('allow no inline script and no framing; API answers are not cached', async () => {
    const http = await headers('http://desk.lan:8080');
    const policy = String(http['content-security-policy']);
    expect(policy).toContain("script-src 'self';");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(http).toMatchObject({
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
    });
    expect(http['permissions-policy']).toContain('camera=()');
    // Plain http on a LAN: upgrading to https would leave a blank page.
    expect(policy).not.toContain('upgrade-insecure-requests');
    expect(http['strict-transport-security']).toBeUndefined();
  });

  it('https adds HSTS and upgrades insecure requests', async () => {
    const https = await headers('https://desk.example.test');
    expect(https['strict-transport-security']).toContain('max-age=');
    expect(https['content-security-policy']).toContain('upgrade-insecure-requests');
  });
});
