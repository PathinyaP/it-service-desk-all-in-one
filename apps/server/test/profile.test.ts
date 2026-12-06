// Own profile (`/api/v1/me`) end to end. Runs on all three databases in CI.
import { createDatabase, newId, seedDefaults, type Database } from '@itdesk/db';
import {
  NOTIFICATION_EVENTS,
  notificationPreferencesSchema,
  profileSchema,
  sessionInfoSchema,
  type NotificationPreferences,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.ts';
import { Actors, as, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

let database: Database;
let app: FastifyInstance;
let plain: Actor;
let other: Actor;

const call = (
  actor: Actor | null,
  method: 'GET' | 'PATCH' | 'PUT',
  url: string,
  payload?: object,
) => app.inject(as(actor, { method, url, ...(payload === undefined ? {} : { payload }) }));

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await buildApp(testConfig(), {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
  });
  const actors = new Actors(app, database);
  // No permissions at all: the profile is for every signed-in user.
  plain = await actors.create([]);
  other = await actors.create([]);
});

afterAll(async () => {
  await app.close();
  await database.disconnect();
});

describe('profile', () => {
  it('needs a session', async () => {
    expect((await call(null, 'GET', '/api/v1/me')).statusCode).toBe(401);
    expect((await call(null, 'GET', '/api/v1/me/notifications')).statusCode).toBe(401);
  });

  it('shows the own profile with organisation details', async () => {
    const departmentId = newId();
    await database.client.department.create({
      data: { id: departmentId, name: `Dept ${departmentId}` },
    });
    await database.client.user.update({
      where: { id: plain.id },
      data: { departmentId, jobTitle: 'Analyst' },
    });
    const res = await call(plain, 'GET', '/api/v1/me');
    expect(res.statusCode).toBe(200);
    const profile = profileSchema.parse(res.json());
    expect(profile).toMatchObject({
      id: plain.id,
      email: plain.email,
      jobTitle: 'Analyst',
      departmentName: `Dept ${departmentId}`,
      mfaEnrolled: false,
      mfaRequired: false,
      recoveryCodesLeft: 0,
    });
    expect(profile.roles.map((r) => r.name)).toEqual(['Test role']);
    expect(profile.roles[0]?.key.startsWith('zz_')).toBe(true);
  });

  it('changes name, phone, language and time zone, and records it', async () => {
    const res = await call(plain, 'PATCH', '/api/v1/me', {
      displayName: 'Pat Profile',
      phone: ' 0812345678 ',
      locale: 'en',
      timeZone: 'Europe/Berlin',
    });
    expect(res.statusCode).toBe(200);
    expect(profileSchema.parse(res.json())).toMatchObject({
      displayName: 'Pat Profile',
      phone: '0812345678',
      timeZone: 'Europe/Berlin',
    });
    // The session reflects it at once (the web app reads zone and language from it).
    const session = sessionInfoSchema.parse(
      (await call(plain, 'GET', '/api/v1/auth/session')).json(),
    );
    expect(session.user).toMatchObject({ displayName: 'Pat Profile', timeZone: 'Europe/Berlin' });

    const audit = await database.client.auditLog.findMany({
      where: { action: 'user.profile_updated', entityId: plain.id },
    });
    expect(audit).toHaveLength(1);
    const details = z
      .record(z.string(), z.object({ from: z.unknown(), to: z.unknown() }))
      .parse(JSON.parse(audit[0]?.details ?? '{}'));
    expect(details.displayName?.to).toBe('Pat Profile');
    expect(details.timeZone).toEqual({ from: 'Asia/Bangkok', to: 'Europe/Berlin' });

    // An empty phone clears it; a call with nothing new records nothing.
    await call(plain, 'PATCH', '/api/v1/me', { phone: '' });
    expect(profileSchema.parse((await call(plain, 'GET', '/api/v1/me')).json()).phone).toBeNull();
    await call(plain, 'PATCH', '/api/v1/me', { displayName: 'Pat Profile' });
    expect(
      await database.client.auditLog.count({
        where: { action: 'user.profile_updated', entityId: plain.id },
      }),
    ).toBe(2);
  });

  it('refuses an unknown language or time zone and ignores admin-only fields', async () => {
    const lang = await call(plain, 'PATCH', '/api/v1/me', { locale: 'xx' });
    expect(lang.statusCode).toBe(400);
    expect(lang.json()).toMatchObject({ code: 'locale_unavailable' });
    const zone = await call(plain, 'PATCH', '/api/v1/me', { timeZone: 'Mars/Olympus' });
    expect(zone.statusCode).toBe(400);
    expect(zone.json()).toMatchObject({ code: 'validation_error' });
    const sneaky = await call(plain, 'PATCH', '/api/v1/me', {
      email: 'other@example.test',
      departmentId: null,
    });
    expect(sneaky.statusCode).toBe(200);
    expect(profileSchema.parse(sneaky.json())).toMatchObject({ email: plain.email });
    expect(profileSchema.parse(sneaky.json()).departmentName).not.toBeNull();
  });

  it('keeps notification switches per user, all on until changed', async () => {
    const start = notificationPreferencesSchema.parse(
      (await call(plain, 'GET', '/api/v1/me/notifications')).json(),
    );
    expect(Object.values(start.email).every(Boolean)).toBe(true);
    expect(Object.values(start.inApp).every(Boolean)).toBe(true);

    const next: NotificationPreferences = {
      email: { ...start.email, slaWarning: false, ticketStatusChanged: false },
      inApp: { ...start.inApp, approvalRequested: false },
    };
    const saved = await call(plain, 'PUT', '/api/v1/me/notifications', next);
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual(next);
    // Saving again replaces the values (no duplicates).
    const again = await call(plain, 'PUT', '/api/v1/me/notifications', next);
    expect(again.json()).toEqual(next);
    expect(await database.client.userPreference.count({ where: { userId: plain.id } })).toBe(
      NOTIFICATION_EVENTS.length * 2,
    );
    // Someone else's switches are untouched.
    const others = notificationPreferencesSchema.parse(
      (await call(other, 'GET', '/api/v1/me/notifications')).json(),
    );
    expect(others.email.slaWarning).toBe(true);

    const partial = await call(plain, 'PUT', '/api/v1/me/notifications', { email: next.email });
    expect(partial.statusCode).toBe(400);
  });
});
