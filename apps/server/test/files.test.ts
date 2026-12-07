// File upload/download end to end: type checks, size limit, safe headers, access, cleanup.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createDatabase, seedDefaults, type Database } from '@itdesk/db';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { buildApp, type AppServices } from '../src/app.ts';
import type { AppConfig } from '../src/config/env.ts';
import type { FileView } from '../src/modules/files/service.ts';
import { Actors, as, multipart, type Actor } from './actors.ts';
import { testConfig } from './helpers.ts';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(64, 7),
]);

let config: AppConfig;
let database: Database;
let app: FastifyInstance;
let services: AppServices;
let alice: Actor;
let bob: Actor;

function upload(actor: Actor | null, fileName: string, content: Buffer | string) {
  const body = multipart(fileName, content);
  return app.inject(
    as(actor, {
      method: 'POST',
      url: '/api/v1/files',
      payload: body.payload,
      headers: body.headers,
    }),
  );
}

function download(actor: Actor | null, id: string) {
  return app.inject(as(actor, { method: 'GET', url: `/api/v1/files/${id}` }));
}

/** Every stored file (no `.part` leftovers allowed). */
function storedFiles(dir = config.FILE_STORAGE_PATH): string[] {
  let found: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  for (const name of entries) {
    const path = join(dir, name);
    found = statSync(path).isDirectory() ? [...found, ...storedFiles(path)] : [...found, path];
  }
  return found;
}

async function newApp(scanner?: () => Promise<boolean>) {
  return buildApp(config, {
    database: await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') }),
    authRateLimits: { login: 10_000, reset: 10_000 },
    ...(scanner ? { fileScanner: scanner } : {}),
  });
}

beforeAll(async () => {
  config = testConfig();
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await seedDefaults(database);
  app = await newApp();
  if (!app.services) throw new Error('no services');
  services = app.services;
  const actors = new Actors(app, database);
  alice = await actors.create([]);
  bob = await actors.create([]);
});

afterAll(async () => {
  await services.settings.reset('uploads.maxSizeMb', null);
  await app.close();
  await database.disconnect();
});

describe('upload', () => {
  it('stores an allowed file and lets only the uploader download it', async () => {
    const res = await upload(alice, 'screenshot.PNG', PNG);
    expect(res.statusCode).toBe(201);
    const view = res.json<FileView>();
    expect(view).toMatchObject({
      fileName: 'screenshot.PNG',
      contentType: 'image/png',
      sizeBytes: PNG.length,
    });

    const own = await download(alice, view.id);
    expect(own.statusCode).toBe(200);
    expect(own.rawPayload.equals(PNG)).toBe(true);
    expect(own.headers['content-type']).toBe('image/png');
    expect(own.headers['content-disposition']).toMatch(/^inline; /);
    expect(own.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(own.headers['cache-control']).toBe('private, no-store');
    expect(own.headers['x-content-type-options']).toBe('nosniff');

    expect((await download(bob, view.id)).statusCode).toBe(404);
    expect((await download(null, view.id)).statusCode).toBe(401);
    expect((await download(alice, 'no-such-file')).statusCode).toBe(404);
  });

  it('keeps a Thai file name and serves text as an attachment', async () => {
    const res = await upload(alice, 'บันทึก ปัญหา.txt', 'เครื่องพิมพ์เสีย\nプリンター故障');
    expect(res.statusCode).toBe(201);
    const view = res.json<FileView>();
    expect(view.fileName).toBe('บันทึก ปัญหา.txt');
    const file = await download(alice, view.id);
    expect(file.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(file.headers['content-disposition']).toContain(
      `attachment; filename="______ _____.txt"; filename*=UTF-8''${encodeURIComponent('บันทึก ปัญหา.txt')}`,
    );
    expect(file.body).toContain('プリンター故障');
  });

  it('refuses types not allowed, wrong content, empty files and missing files', async () => {
    const before = storedFiles().length;
    expect((await upload(alice, 'setup.exe', 'MZ')).json()).toMatchObject({
      code: 'file_type_not_allowed',
    });
    expect((await upload(alice, 'noextension', 'hello')).statusCode).toBe(400);
    const mismatch = await upload(alice, 'invoice.pdf', PNG);
    expect(mismatch.statusCode).toBe(400);
    expect(mismatch.json()).toMatchObject({ code: 'file_type_mismatch' });
    expect((await upload(alice, 'empty.txt', '')).json()).toMatchObject({ code: 'file_empty' });
    const binary = await upload(alice, 'notes.txt', Buffer.from([0x4d, 0x5a, 0x00, 0x01]));
    expect(binary.json()).toMatchObject({ code: 'file_type_mismatch' });
    const accepted = await upload(alice, 'a.txt', 'x');
    expect(accepted.statusCode).toBe(201);
    const wrongField = multipart('a.txt', 'x', 'other');
    const missing = await app.inject(
      as(alice, {
        method: 'POST',
        url: '/api/v1/files',
        payload: wrongField.payload,
        headers: wrongField.headers,
      }),
    );
    expect(missing.json()).toMatchObject({ code: 'file_missing' });
    // Refused uploads leave nothing on disk (the one accepted upload above adds one file).
    expect(storedFiles().length).toBe(before + 1);
    expect(storedFiles().some((path) => path.endsWith('.part'))).toBe(false);
  });

  it('refuses a file over the size limit (413) and keeps nothing', async () => {
    await services.settings.set('uploads.maxSizeMb', 1, null);
    const before = storedFiles().length;
    const big = Buffer.alloc(1024 * 1024 + 1, 0x41);
    const res = await upload(alice, 'big.txt', big);
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ code: 'file_too_large' });
    expect(storedFiles().length).toBe(before);
    expect((await upload(alice, 'exact.txt', big.subarray(1))).statusCode).toBe(201);
    await services.settings.reset('uploads.maxSizeMb', null);
  });

  it('needs a signed-in user and the CSRF token', async () => {
    expect((await upload(null, 'a.txt', 'x')).statusCode).toBe(401);
    const body = multipart('a.txt', 'x');
    const noCsrf = await app.inject({
      method: 'POST',
      url: '/api/v1/files',
      payload: body.payload,
      headers: body.headers,
      cookies: as(alice, { url: '/' }).cookies ?? {},
    });
    expect(noCsrf.statusCode).toBe(403);
  });

  it('a virus scanner can reject the file (422) and it is removed', async () => {
    const scanned = await newApp(() => Promise.resolve(false));
    try {
      const actor = await new Actors(scanned, database).create([]);
      const before = storedFiles().length;
      const body = multipart('eicar.txt', 'X5O!P%@AP');
      const res = await scanned.inject(
        as(actor, {
          method: 'POST',
          url: '/api/v1/files',
          payload: body.payload,
          headers: body.headers,
        }),
      );
      expect(res.statusCode).toBe(422);
      expect(res.json()).toMatchObject({ code: 'file_rejected' });
      expect(storedFiles().length).toBe(before);
    } finally {
      await scanned.close();
    }
  });
});

describe('cleanup', () => {
  it('removes pending uploads older than the cut-off, bytes and row', async () => {
    const res = await upload(bob, 'old.txt', 'stale');
    const { id } = res.json<FileView>();
    const row = await database.client.attachment.findUniqueOrThrow({ where: { id } });
    const before = storedFiles().length;

    // Other test files share the database and may leave older pending uploads: clear those first.
    const cutOff = new Date(row.createdAt.getTime() - 1000);
    await services.files.cleanupPending(cutOff);
    expect(await database.client.attachment.count({ where: { id } })).toBe(1);
    expect(await services.files.cleanupPending(cutOff)).toBe(0);
    const removed = await services.files.cleanupPending(new Date(Date.now() + 1000));
    expect(removed).toBeGreaterThanOrEqual(1);
    expect(await database.client.attachment.count({ where: { id } })).toBe(0);
    expect(storedFiles().length).toBeLessThan(before);
    expect((await download(bob, id)).statusCode).toBe(404);
  });
});
