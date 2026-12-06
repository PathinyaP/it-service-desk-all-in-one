// Auth flows end to end over HTTP against the real database (all three providers in CI).
import { createDatabase, newId, type Database } from '@itdesk/db';
import { sessionInfoSchema } from '@itdesk/shared';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { generateSync } from 'otplib';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { hashPassword } from '../src/modules/identity/password.ts';
import { SESSION_COOKIE } from '../src/modules/identity/routes.ts';
import type { AuthEvent, PasswordResetMail } from '../src/modules/identity/service.ts';
import { testConfig } from './helpers.ts';

const PASSWORD = 'a long enough test passphrase';
const run = newId().slice(-10);
let seq = 0;

let database: Database;
let app: FastifyInstance;
const mails: PasswordResetMail[] = [];
const events: AuthEvent[] = [];

async function newApp(overrides: { login: number; reset: number } = { login: 1000, reset: 1000 }) {
  return buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    passwordResetMailer: (mail) => {
      mails.push(mail);
      return Promise.resolve();
    },
    onAuthEvent: (event) => events.push(event),
    authRateLimits: overrides,
  });
}

async function createUser(options: { roles?: string[]; isActive?: boolean } = {}) {
  seq += 1;
  const email = `user${String(seq)}-${run}@example.test`;
  const id = newId();
  await database.client.user.create({
    data: {
      id,
      email,
      emailNormalized: email,
      displayName: `Test User ${String(seq)}`,
      passwordHash: await hashPassword(PASSWORD),
      isActive: options.isActive ?? true,
    },
  });
  for (const key of options.roles ?? []) {
    const role = await database.client.role.upsert({
      where: { key },
      create: { id: newId(), key, name: key },
      update: {},
    });
    await database.client.userRole.create({ data: { userId: id, roleId: role.id } });
  }
  return { id, email };
}

interface Session {
  cookie: string;
  csrf: string;
}

/** Cookie from the response; CSRF token from the body (or from info when it is nested). */
function sessionOf(res: LightMyRequestResponse, info: unknown = res.json()): Session {
  const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
  if (!cookie) throw new Error('no session cookie');
  return { cookie: cookie.value, csrf: sessionInfoSchema.parse(info).csrfToken };
}

function login(email: string, password = PASSWORD, rememberMe = false) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password, rememberMe },
  });
}

function post(url: string, session: Session | null, payload: object = {}) {
  return app.inject({
    method: 'POST',
    url,
    payload,
    ...(session
      ? { cookies: { [SESSION_COOKIE]: session.cookie }, headers: { 'x-csrf-token': session.csrf } }
      : {}),
  });
}

function getSession(session: Session) {
  return app.inject({
    method: 'GET',
    url: '/api/v1/auth/session',
    cookies: { [SESSION_COOKIE]: session.cookie },
  });
}

/** A code for the next 30 s step: the step just used at confirm cannot be replayed. */
function nextTotp(secret: string) {
  return generateSync({ secret, epoch: Math.floor(Date.now() / 1000) + 30 });
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  app = await newApp();
});

afterEach(() => {
  mails.length = 0;
  events.length = 0;
});

afterAll(async () => {
  await app.services?.settings.reset('security.lockout.maxFailures', null);
  await app.close();
  await database.disconnect();
});

describe('login and sessions', () => {
  it('signs in with a secure session cookie and returns session info', async () => {
    const user = await createUser();
    const res = await login(user.email.toUpperCase());
    expect(res.statusCode).toBe(200);
    const body = sessionInfoSchema.parse(res.json());
    expect(body).toMatchObject({ status: 'ok', mfaEnrolled: false, user: { email: user.email } });
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/' });
    expect(cookie?.expires).toBeUndefined(); // no "remember me" → browser-session cookie

    const stored = await database.client.session.findFirst({ where: { userId: user.id } });
    expect(stored?.tokenHash).not.toBe(cookie?.value); // only the hash is stored

    const again = await getSession(sessionOf(res));
    expect(again.statusCode).toBe(200);
    expect(events.map((e) => e.type)).toContain('login.succeeded');
  });

  it('gives the same answer for wrong password, unknown email and inactive users', async () => {
    const active = await createUser();
    const inactive = await createUser({ isActive: false });
    for (const res of [
      await login(active.email, 'wrong password here'),
      await login(`nobody-${run}@example.test`),
      await login(inactive.email),
    ]) {
      expect(res.statusCode).toBe(401);
      expect(res.json()).toMatchObject({ code: 'invalid_credentials' });
      expect(res.cookies.find((c) => c.name === SESSION_COOKIE)).toBeUndefined();
    }
  });

  it('rejects bad input with a validation problem', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'not-an-email', password: '' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ code: 'validation_error' });
  });

  it('without a session, protected endpoints answer 401', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/v1/auth/session' });
    expect(res.statusCode).toBe(401);
    expect(res.json()).toMatchObject({ code: 'unauthenticated' });
  });

  it('requires the CSRF token for state-changing requests', async () => {
    const user = await createUser();
    const session = sessionOf(await login(user.email));
    const noToken = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/logout',
      cookies: { [SESSION_COOKIE]: session.cookie },
    });
    expect(noToken.statusCode).toBe(403);
    expect(noToken.json()).toMatchObject({ code: 'csrf_failed' });

    const other = sessionOf(await login(user.email));
    const wrongToken = await post('/api/v1/auth/logout', { ...session, csrf: other.csrf });
    expect(wrongToken.statusCode).toBe(403);

    expect((await post('/api/v1/auth/logout', session)).statusCode).toBe(204);
    expect((await getSession(session)).statusCode).toBe(401);
    expect((await getSession(other)).statusCode).toBe(200);
  });

  it('remember me sets a persistent cookie with the long idle timeout', async () => {
    const user = await createUser();
    const res = await login(user.email, PASSWORD, true);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE);
    const days = ((cookie?.expires?.getTime() ?? 0) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29);
  });

  it('logout everywhere revokes every session of the user', async () => {
    const user = await createUser();
    const a = sessionOf(await login(user.email));
    const b = sessionOf(await login(user.email));
    expect((await post('/api/v1/auth/logout-all', a)).statusCode).toBe(204);
    expect((await getSession(a)).statusCode).toBe(401);
    expect((await getSession(b)).statusCode).toBe(401);
  });
});

describe('lockout', () => {
  it('locks the account after the configured number of failures', async () => {
    await app.services?.settings.set('security.lockout.maxFailures', 3, null);
    const user = await createUser();
    for (let i = 0; i < 3; i += 1) await login(user.email, 'wrong password here');
    expect(events.map((e) => e.type)).toContain('account.locked');

    const locked = await login(user.email); // correct password, still refused
    expect(locked.statusCode).toBe(401);

    await database.client.user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() - 1000) },
    });
    expect((await login(user.email)).statusCode).toBe(200);
    await app.services?.settings.reset('security.lockout.maxFailures', null);
  });

  it('rate-limits login attempts per IP', async () => {
    const limited = await newApp({ login: 2, reset: 2 });
    try {
      const attempt = () =>
        limited.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload: { email: `x-${run}@example.test`, password: 'x' },
        });
      await attempt();
      await attempt();
      const third = await attempt();
      expect(third.statusCode).toBe(429);
      expect(third.json()).toMatchObject({ code: 'rate_limited' });
      expect(third.headers['retry-after']).toBeDefined();
    } finally {
      await limited.close();
    }
  });
});

describe('MFA (TOTP + recovery codes)', () => {
  async function enrol(session: Session, password?: string) {
    const setup = await post('/api/v1/auth/mfa/setup', session, password ? { password } : {});
    expect(setup.statusCode).toBe(200);
    const { secret, uri } = setup.json<{ secret: string; uri: string }>();
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    const confirm = await post('/api/v1/auth/mfa/setup/confirm', session, {
      code: generateSync({ secret }),
    });
    expect(confirm.statusCode).toBe(200);
    const body = confirm.json<{ codes: string[]; session: unknown }>();
    return { secret, codes: body.codes, next: sessionOf(confirm, body.session) };
  }

  it('optional enrolment needs the password, then login asks for a code', async () => {
    const user = await createUser();
    const session = sessionOf(await login(user.email));
    expect((await post('/api/v1/auth/mfa/setup', session)).statusCode).toBe(401);

    const { secret, codes } = await enrol(session, PASSWORD);
    expect(codes).toHaveLength(10);
    expect(events.map((e) => e.type)).toContain('mfa.enabled');

    const first = await login(user.email);
    expect(first.json()).toMatchObject({ status: 'mfa_required' });
    const pending = sessionOf(first);
    // Half-signed-in sessions cannot use the rest of the API.
    expect((await post('/api/v1/auth/logout-all', pending)).statusCode).toBe(403);

    const wrong = await post('/api/v1/auth/mfa/verify', pending, { code: '000000' });
    expect(wrong.statusCode).toBe(401);

    const ok = await post('/api/v1/auth/mfa/verify', pending, { code: nextTotp(secret) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ status: 'ok', mfaEnrolled: true });
    // The session token rotates after the second factor.
    expect(sessionOf(ok).cookie).not.toBe(pending.cookie);
    expect((await getSession(pending)).statusCode).toBe(401);

    // The same code cannot be used again.
    const replay = await post('/api/v1/auth/mfa/verify', sessionOf(await login(user.email)), {
      code: nextTotp(secret),
    });
    expect(replay.statusCode).toBe(401);
  });

  it('recovery codes work once', async () => {
    const user = await createUser();
    const { codes } = await enrol(sessionOf(await login(user.email)), PASSWORD);
    const code = codes[0] ?? '';

    const first = await post('/api/v1/auth/mfa/verify', sessionOf(await login(user.email)), {
      code: code.toUpperCase().replaceAll('-', ' '),
    });
    expect(first.statusCode).toBe(200);
    expect(events.map((e) => e.type)).toContain('mfa.recovery_code_used');

    const second = await post('/api/v1/auth/mfa/verify', sessionOf(await login(user.email)), {
      code,
    });
    expect(second.statusCode).toBe(401);
  });

  it('roles that require MFA must enrol before using the app and cannot disable it', async () => {
    const user = await createUser({ roles: ['admin'] });
    const res = await login(user.email);
    expect(res.json()).toMatchObject({ status: 'mfa_setup_required' });
    const session = sessionOf(res);
    expect((await post('/api/v1/auth/logout-all', session)).statusCode).toBe(403);

    const { next } = await enrol(session); // no password needed right after login
    expect((await getSession(next)).json()).toMatchObject({ status: 'ok', mfaEnrolled: true });

    const disable = await post('/api/v1/auth/mfa/disable', next, { password: PASSWORD });
    expect(disable.statusCode).toBe(409);
    expect(disable.json()).toMatchObject({ code: 'mfa_required_by_role' });
  });

  it('regenerating recovery codes invalidates the old ones', async () => {
    const user = await createUser();
    const { codes, next } = await enrol(sessionOf(await login(user.email)), PASSWORD);
    const fresh = await post('/api/v1/auth/mfa/recovery-codes', next, { password: PASSWORD });
    expect(fresh.statusCode).toBe(200);
    const old = await post('/api/v1/auth/mfa/verify', sessionOf(await login(user.email)), {
      code: codes[0],
    });
    expect(old.statusCode).toBe(401);
  });
});

describe('passwords', () => {
  function tokenFrom(mail: PasswordResetMail | undefined): string {
    return new URL(mail?.resetUrl ?? 'http://x/').hash.replace('#token=', '');
  }

  it('forgot password answers the same for unknown emails and sends nothing', async () => {
    const res = await post('/api/v1/auth/password/forgot', null, {
      email: `nobody-${run}@example.test`,
    });
    expect(res.statusCode).toBe(202);
    expect(mails).toHaveLength(0);
  });

  it('reset link: weak password keeps the link, strong one resets and ends sessions', async () => {
    const user = await createUser();
    const old = sessionOf(await login(user.email));
    expect(
      (await post('/api/v1/auth/password/forgot', null, { email: user.email })).statusCode,
    ).toBe(202);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe(user.email);
    const token = tokenFrom(mails[0]);
    const stored = await database.client.passwordResetToken.findFirst({
      where: { userId: user.id },
    });
    expect(stored?.tokenHash).not.toBe(token);

    const weak = await post('/api/v1/auth/password/reset', null, {
      token,
      newPassword: 'short',
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json()).toMatchObject({ code: 'weak_password', issues: ['too_short'] });

    const newPassword = 'a brand new passphrase for this user';
    const ok = await post('/api/v1/auth/password/reset', null, { token, newPassword });
    expect(ok.statusCode).toBe(204);
    expect((await getSession(old)).statusCode).toBe(401);
    expect((await login(user.email, newPassword)).statusCode).toBe(200);

    const reuse = await post('/api/v1/auth/password/reset', null, { token, newPassword });
    expect(reuse.statusCode).toBe(400);
    expect(reuse.json()).toMatchObject({ code: 'invalid_reset_token' });
  });

  it('a newer reset link replaces the older one', async () => {
    const user = await createUser();
    await post('/api/v1/auth/password/forgot', null, { email: user.email });
    await post('/api/v1/auth/password/forgot', null, { email: user.email });
    const [first, second] = mails.map(tokenFrom);
    const newPassword = 'another fresh passphrase here';
    expect(
      (await post('/api/v1/auth/password/reset', null, { token: first, newPassword })).statusCode,
    ).toBe(400);
    expect(
      (await post('/api/v1/auth/password/reset', null, { token: second, newPassword })).statusCode,
    ).toBe(204);
  });

  it('changing the password needs the current one and ends other sessions', async () => {
    const user = await createUser();
    const mine = sessionOf(await login(user.email));
    const other = sessionOf(await login(user.email));
    const newPassword = 'my updated passphrase is long';

    const wrong = await post('/api/v1/auth/password/change', mine, {
      currentPassword: 'not my password',
      newPassword,
    });
    expect(wrong.statusCode).toBe(401);

    const ok = await post('/api/v1/auth/password/change', mine, {
      currentPassword: PASSWORD,
      newPassword,
    });
    expect(ok.statusCode).toBe(204);
    expect((await getSession(mine)).statusCode).toBe(200);
    expect((await getSession(other)).statusCode).toBe(401);
  });
});
