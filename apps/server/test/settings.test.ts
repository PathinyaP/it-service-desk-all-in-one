// Settings service against the real database (SQLite locally; all three providers in CI).
import { createDatabase, type Database } from '@itdesk/db';
import { defineSetting } from '@itdesk/shared';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';
import { createSecretBox } from '../src/core/crypto/secret-box.ts';
import { SettingsRepository } from '../src/core/settings/repo.ts';
import { SettingsService } from '../src/core/settings/service.ts';

// Test-only keys so a shared CI database never clashes with real settings.
const registry = {
  'zztest.label': defineSetting(z.string().max(450), 'default'),
  'zztest.list': defineSetting(z.array(z.string()), []),
  'zztest.token': defineSetting(z.string(), '', { secret: true }),
} as const;

const silent = { warn: () => undefined, error: () => undefined };
const secretBox = createSecretBox('integration-secret-'.padEnd(48, 'x'), 'settings');
let database: Database;

function service() {
  return new SettingsService({
    store: new SettingsRepository(database),
    secretBox,
    logger: silent,
    registry,
  });
}

beforeAll(async () => {
  database = await createDatabase({ provider: inject('dbProvider'), url: inject('dbUrl') });
  await database.client.setting.deleteMany({ where: { key: { startsWith: 'zztest.' } } });
});

afterAll(async () => {
  await database.client.setting.deleteMany({ where: { key: { startsWith: 'zztest.' } } });
  await database.disconnect();
});

describe('settings in the database', () => {
  it('persists values across service instances (long Thai/Japanese text, arrays)', async () => {
    const label = 'ระบบแจ้งซ่อมไอที — ITヘルプデスク '.repeat(12).slice(0, 450);
    await service().set('zztest.label', label, 'admin-1');
    await service().set('zztest.list', ['a', 'b'], null);

    const fresh = service();
    expect(await fresh.get('zztest.label')).toBe(label);
    expect(await fresh.get('zztest.list')).toEqual(['a', 'b']);
    const row = await database.client.setting.findUnique({ where: { key: 'zztest.label' } });
    expect(row?.updatedBy).toBe('admin-1');
  });

  it('stores secrets encrypted and updates in place', async () => {
    await service().set('zztest.token', 'first-token', null);
    await service().set('zztest.token', 'second-token', null);
    const row = await database.client.setting.findUnique({ where: { key: 'zztest.token' } });
    expect(row?.isSecret).toBe(true);
    expect(row?.value).not.toContain('token');
    expect(await service().get('zztest.token')).toBe('second-token');
  });

  it('reset deletes the row', async () => {
    const settings = service();
    await settings.set('zztest.list', ['x'], null);
    await settings.reset('zztest.list', null);
    expect(await database.client.setting.count({ where: { key: 'zztest.list' } })).toBe(0);
    expect(await service().get('zztest.list')).toEqual([]);
  });
});
