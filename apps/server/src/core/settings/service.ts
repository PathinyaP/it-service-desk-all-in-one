import {
  SETTINGS,
  type AppSettings,
  type SettingKey,
  type SettingValue,
  type SettingView,
  type SettingsRegistry,
} from '@itdesk/shared';
import { AppError } from '../errors.ts';
import { SecretDecryptError, type SecretBox } from '../crypto/secret-box.ts';
import type { SettingsStore, StoredSetting } from './repo.ts';

/** Shown instead of a secret in change events (and so in the audit log). */
export const MASK = '********';

export class UnknownSettingError extends AppError {
  override readonly name = 'UnknownSettingError';
  constructor(key: string) {
    super(400, 'unknown_setting', `Unknown setting: ${key}`);
  }
}

export class InvalidSettingError extends AppError {
  override readonly name = 'InvalidSettingError';
  readonly issues: readonly { path: string; message: string }[];
  constructor(key: string, issues: readonly { path: string; message: string }[]) {
    super(400, 'invalid_setting', `Invalid value for setting: ${key}`, { issues });
    this.issues = issues;
  }
}

export interface SettingChange {
  kind: 'set' | 'reset';
  key: string;
  secret: boolean;
  /** Secrets are `MASK` (or null when unset); never the real value. */
  oldValue: unknown;
  newValue: unknown;
  actorId: string | null;
  actorIp: string | null;
}

export type SettingChangeListener = (change: SettingChange) => void | Promise<void>;

interface Logger {
  warn(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

interface CachedSetting {
  /** Decoded value; `undefined` when the stored secret cannot be decrypted. */
  value: unknown;
  readable: boolean;
  isSecret: boolean;
  updatedAt: Date;
  updatedBy: string | null;
}

export interface SettingsServiceOptions<R extends SettingsRegistry> {
  store: SettingsStore;
  secretBox: SecretBox;
  logger: Logger;
  /** Defaults to the app registry; tests pass their own. */
  registry?: R;
}

/**
 * Typed settings with an in-memory cache (one process, ADR-003). The table is small, so the first
 * read loads every row; writes go to the DB first, then update the cache, then notify listeners.
 */
export class SettingsService<R extends SettingsRegistry = AppSettings> {
  private readonly store: SettingsStore;
  private readonly box: SecretBox;
  private readonly log: Logger;
  private readonly registry: R;
  private readonly listeners = new Set<SettingChangeListener>();
  private cache: Promise<Map<string, CachedSetting>> | undefined;

  constructor(options: SettingsServiceOptions<R>) {
    this.store = options.store;
    this.box = options.secretBox;
    this.log = options.logger;
    this.registry = options.registry ?? (SETTINGS as unknown as R);
  }

  /** The stored value, or the default when unset. Throws if a stored secret cannot be decrypted. */
  async get<K extends SettingKey<R>>(key: K): Promise<SettingValue<K, R>> {
    const definition = this.definition(key);
    const cached = (await this.load()).get(key);
    if (!cached) return definition.default as SettingValue<K, R>;
    if (!cached.readable) throw new SecretDecryptError();
    return cached.value as SettingValue<K, R>;
  }

  /** Validate, store (encrypted if secret) and notify. Storing the current value is a no-op. */
  async set<K extends SettingKey<R>>(
    key: K,
    value: SettingValue<K, R>,
    actorId: string | null,
    actorIp: string | null = null,
  ): Promise<void> {
    const definition = this.definition(key);
    const parsed = definition.schema.safeParse(value);
    if (!parsed.success) {
      throw new InvalidSettingError(
        key,
        parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      );
    }
    const json = JSON.stringify(parsed.data);
    const cache = await this.load();
    const before = cache.get(key);
    if (before?.readable && JSON.stringify(before.value) === json) return;

    const row = await this.store.upsert({
      key,
      value: definition.secret ? this.box.encrypt(json, key) : json,
      isSecret: definition.secret,
      updatedBy: actorId,
    });
    cache.set(key, toCached(row, parsed.data));
    await this.emit({
      kind: 'set',
      key,
      secret: definition.secret,
      oldValue: this.shown(key, before),
      newValue: definition.secret ? MASK : parsed.data,
      actorId,
      actorIp,
    });
  }

  /** Remove the stored value so the default applies again. */
  async reset(
    key: SettingKey<R>,
    actorId: string | null,
    actorIp: string | null = null,
  ): Promise<void> {
    const definition = this.definition(key);
    const cache = await this.load();
    const before = cache.get(key);
    if (!before) return;
    await this.store.remove(key);
    cache.delete(key);
    await this.emit({
      kind: 'reset',
      key,
      secret: definition.secret,
      oldValue: this.shown(key, before),
      newValue: definition.secret ? null : definition.default,
      actorId,
      actorIp,
    });
  }

  /** Every registered setting, secrets masked — safe to return from an API. */
  async list(): Promise<SettingView[]> {
    const cache = await this.load();
    return Object.entries(this.registry).map(([key, definition]) => {
      const cached = cache.get(key);
      const base = {
        key,
        secret: definition.secret,
        isDefault: !cached,
        updatedAt: cached ? cached.updatedAt.toISOString() : null,
        updatedBy: cached?.updatedBy ?? null,
      };
      return definition.secret
        ? { ...base, value: null, isSet: cached !== undefined }
        : { ...base, value: cached ? cached.value : definition.default };
    });
  }

  /** Subscribe to changes (audit log, caches elsewhere). Returns an unsubscribe function. */
  onChange(listener: SettingChangeListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Drop the cache (e.g. after a restore); the next read reloads from the DB. */
  invalidate(): void {
    this.cache = undefined;
  }

  private definition(key: string) {
    const definition = Object.hasOwn(this.registry, key) ? this.registry[key] : undefined;
    if (!definition) throw new UnknownSettingError(key);
    return definition;
  }

  private shown(key: string, cached: CachedSetting | undefined): unknown {
    const definition = this.definition(key);
    if (definition.secret) return cached ? MASK : null;
    return cached ? cached.value : definition.default;
  }

  private load(): Promise<Map<string, CachedSetting>> {
    if (!this.cache) {
      const loading = this.store.findAll().then((rows) => this.decodeAll(rows));
      // A failed load must not stick: the next call tries again.
      loading.catch(() => {
        if (this.cache === loading) this.cache = undefined;
      });
      this.cache = loading;
    }
    return this.cache;
  }

  private decodeAll(rows: StoredSetting[]): Map<string, CachedSetting> {
    const map = new Map<string, CachedSetting>();
    for (const row of rows) {
      const definition = Object.hasOwn(this.registry, row.key) ? this.registry[row.key] : undefined;
      if (!definition) continue; // removed in a newer version; harmless
      let text: string;
      try {
        text = row.isSecret ? this.box.decrypt(row.value, row.key) : row.value;
      } catch {
        // Usually APP_SECRET changed. Keep the row visible as "set" but unreadable.
        this.log.error({ key: row.key }, 'stored secret setting cannot be decrypted');
        map.set(row.key, { ...toCached(row, undefined), readable: false });
        continue;
      }
      const parsed = definition.schema.safeParse(safeJson(text));
      if (!parsed.success) {
        // Value no longer fits the schema (e.g. limits tightened): fall back to the default.
        this.log.warn({ key: row.key }, 'stored setting is invalid; using the default');
        continue;
      }
      map.set(row.key, toCached(row, parsed.data));
    }
    return map;
  }

  private async emit(change: SettingChange): Promise<void> {
    for (const listener of this.listeners) {
      try {
        await listener(change);
      } catch (error) {
        // The change is already stored; a failing listener must not undo or hide it.
        this.log.error({ err: error, key: change.key }, 'settings change listener failed');
      }
    }
  }
}

function toCached(row: StoredSetting, value: unknown): CachedSetting {
  return {
    value,
    readable: true,
    isSecret: row.isSecret,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}
