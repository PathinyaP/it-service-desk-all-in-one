import type { AuditLogEntry, AuditLogQuery } from '@itdesk/shared';
import type { AuditRepository } from './repo.ts';

export interface AuditEntry {
  /** Dotted verb, e.g. `auth.login.failed`, `settings.update`, `file.uploaded`. */
  action: string;
  actorId: string | null;
  actorIp?: string | null;
  entity?: string | null;
  entityId?: string | null;
  /** Free-form context; values under secret-looking keys are masked before storing. */
  details?: Record<string, unknown>;
}

/** Who did an admin action, for audit rows. */
export interface AuditActor {
  id: string;
  ip: string | null;
}

export const MASKED = '********';
const SECRET_KEY = /(password|secret|token|apikey|api_key|credential|recovery)/i;
const MAX_DEPTH = 6;

/**
 * Replace values of secret-looking keys anywhere in the object (defence in depth). Booleans stay:
 * a flag such as `secret: true` says what something is, not what it holds.
 */
export function maskSecrets(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => maskSecrets(item, depth + 1));
  return Object.fromEntries(
    Object.entries(value).map(([key, inner]) => [
      key,
      SECRET_KEY.test(key) && inner !== null && inner !== undefined && typeof inner !== 'boolean'
        ? MASKED
        : maskSecrets(inner, depth + 1),
    ]),
  );
}

/** Append-only audit log (docs/06-security.md "Logging & audit"). */
export class AuditService {
  private readonly repo: AuditRepository;

  constructor(repo: AuditRepository) {
    this.repo = repo;
  }

  async record(entry: AuditEntry): Promise<void> {
    await this.repo.append({
      action: entry.action,
      actorId: entry.actorId,
      actorIp: entry.actorIp ?? null,
      entity: entry.entity ?? null,
      entityId: entry.entityId ?? null,
      details: entry.details ? JSON.stringify(maskSecrets(entry.details)) : null,
    });
  }

  async list(query: AuditLogQuery): Promise<{ items: AuditLogEntry[]; nextCursor: string | null }> {
    // One extra row tells whether another page exists.
    const rows = await this.repo.list({
      ...(query.from ? { from: new Date(query.from) } : {}),
      ...(query.to ? { to: new Date(query.to) } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.cursor ? { before: query.cursor } : {}),
      limit: query.limit + 1,
    });
    const page = rows.slice(0, query.limit);
    return {
      items: page.map((row) => ({
        ...row,
        at: row.at.toISOString(),
        details: row.details === null ? null : (JSON.parse(row.details) as unknown),
      })),
      nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
    };
  }
}
