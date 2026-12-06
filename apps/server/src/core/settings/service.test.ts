import { defineSetting } from '@itdesk/shared';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createSecretBox, SecretDecryptError } from '../crypto/secret-box.ts';
import type { SettingsStore, StoredSetting } from './repo.ts';
import {
  InvalidSettingError,
  MASK,
  SettingsService,
  UnknownSettingError,
  type SettingChange,
} from './service.ts';

const registry = {
  'test.name': defineSetting(z.string().min(1).max(20), 'Default'),
  'test.limit': defineSetting(z.number().int().min(1).max(10), 5),
  'test.password': defineSetting(z.string().max(100), '', { secret: true }),
} as const;

class MemoryStore implements SettingsStore {
  readonly rows = new Map<string, StoredSetting>();
  findAllCalls = 0;
  findAll() {
    this.findAllCalls += 1;
    return Promise.resolve([...this.rows.values()]);
  }
  upsert(row: Omit<StoredSetting, 'updatedAt'>) {
    const stored = { ...row, updatedAt: new Date() };
    this.rows.set(row.key, stored);
    return Promise.resolve(stored);
  }
  remove(key: string) {
    this.rows.delete(key);
    return Promise.resolve();
  }
}

const SECRET = 'unit-test-secret-'.padEnd(48, 'x');

function setup(secret = SECRET, store = new MemoryStore()) {
  const logger = { warn: vi.fn(), error: vi.fn() };
  const service = new SettingsService({
    store,
    secretBox: createSecretBox(secret, 'settings'),
    logger,
    registry,
  });
  const changes: SettingChange[] = [];
  service.onChange((change) => {
    changes.push(change);
  });
  return { service, store, logger, changes };
}

describe('SettingsService', () => {
  it('returns defaults when nothing is stored', async () => {
    const { service } = setup();
    expect(await service.get('test.name')).toBe('Default');
    expect(await service.get('test.limit')).toBe(5);
  });

  it('stores, caches and returns a value', async () => {
    const { service, store } = setup();
    await service.set('test.limit', 7, 'user-1');
    expect(await service.get('test.limit')).toBe(7);
    expect(await service.get('test.limit')).toBe(7);
    expect(store.findAllCalls).toBe(1);
    expect(store.rows.get('test.limit')).toMatchObject({ value: '7', updatedBy: 'user-1' });
  });

  it('rejects unknown keys and invalid values without writing', async () => {
    const { service, store } = setup();
    // @ts-expect-error — unknown key is a type error too
    await expect(service.get('nope.key')).rejects.toThrow(UnknownSettingError);
    await expect(service.set('test.limit', 99, null)).rejects.toThrow(InvalidSettingError);
    await expect(service.get('__proto__' as 'test.name')).rejects.toThrow(UnknownSettingError);
    expect(store.rows.size).toBe(0);
  });

  it('encrypts secrets at rest and masks them in events and lists', async () => {
    const { service, store, changes } = setup();
    await service.set('test.password', 'hunter2', 'admin-1');
    expect(store.rows.get('test.password')?.value).not.toContain('hunter2');
    expect(store.rows.get('test.password')?.isSecret).toBe(true);
    expect(await service.get('test.password')).toBe('hunter2');

    expect(changes).toEqual([
      {
        kind: 'set',
        key: 'test.password',
        secret: true,
        oldValue: null,
        newValue: MASK,
        actorId: 'admin-1',
        actorIp: null,
      },
    ]);
    const view = (await service.list()).find((s) => s.key === 'test.password');
    expect(view).toMatchObject({ value: null, isSet: true, secret: true, isDefault: false });
    expect(JSON.stringify(await service.list())).not.toContain('hunter2');
  });

  it('reads values written by an earlier process (fresh cache)', async () => {
    const first = setup();
    await first.service.set('test.password', 'hunter2', null);
    await first.service.set('test.name', 'Acme', null);
    const second = setup(SECRET, first.store);
    expect(await second.service.get('test.password')).toBe('hunter2');
    expect(await second.service.get('test.name')).toBe('Acme');
  });

  it('emits old and new values; storing the same value again is a no-op', async () => {
    const { service, changes } = setup();
    await service.set('test.name', 'Acme', 'u1');
    await service.set('test.name', 'Acme', 'u1');
    await service.set('test.name', 'Beta', 'u2');
    expect(changes.map((c) => [c.oldValue, c.newValue, c.actorId])).toEqual([
      ['Default', 'Acme', 'u1'],
      ['Acme', 'Beta', 'u2'],
    ]);
  });

  it('reset removes the row and the default applies again', async () => {
    const { service, store, changes } = setup();
    await service.set('test.limit', 3, null);
    await service.reset('test.limit', 'u1');
    expect(store.rows.has('test.limit')).toBe(false);
    expect(await service.get('test.limit')).toBe(5);
    expect(changes.at(-1)).toMatchObject({ oldValue: 3, newValue: 5, actorId: 'u1' });
    await service.reset('test.limit', 'u1'); // nothing stored: no event
    expect(changes).toHaveLength(2);
  });

  it('falls back to the default when a stored value no longer fits the schema', async () => {
    const store = new MemoryStore();
    store.rows.set('test.limit', {
      key: 'test.limit',
      value: '50',
      isSecret: false,
      updatedAt: new Date(),
      updatedBy: null,
    });
    const { service, logger } = setup(SECRET, store);
    expect(await service.get('test.limit')).toBe(5);
    expect(logger.warn).toHaveBeenCalledWith({ key: 'test.limit' }, expect.any(String));
  });

  it('fails loudly for a secret that cannot be decrypted (APP_SECRET changed)', async () => {
    const first = setup();
    await first.service.set('test.password', 'hunter2', null);
    const { service, logger } = setup('a-different-app-secret-'.padEnd(48, 'z'), first.store);
    await expect(service.get('test.password')).rejects.toThrow(SecretDecryptError);
    expect(logger.error).toHaveBeenCalled();
    expect((await service.list()).find((s) => s.key === 'test.password')?.isSet).toBe(true);
    // Setting it again repairs it.
    await service.set('test.password', 'new-one', null);
    expect(await service.get('test.password')).toBe('new-one');
  });

  it('a failing listener does not undo the change', async () => {
    const { service, logger } = setup();
    service.onChange(() => {
      throw new Error('listener broke');
    });
    await service.set('test.name', 'Acme', null);
    expect(await service.get('test.name')).toBe('Acme');
    expect(logger.error).toHaveBeenCalled();
  });

  it('unsubscribe stops events', async () => {
    const { service } = setup();
    const listener = vi.fn();
    const off = service.onChange(listener);
    off();
    await service.set('test.name', 'Acme', null);
    expect(listener).not.toHaveBeenCalled();
  });
});
