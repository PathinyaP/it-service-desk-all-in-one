import { newId, type Database } from '@itdesk/db';
import { sessionInfoSchema } from '@itdesk/shared';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { hashPassword } from '../src/modules/identity/password.ts';
import { SESSION_COOKIE } from '../src/modules/identity/routes.ts';

const PASSWORD = 'a long enough test passphrase';

export interface Actor {
  id: string;
  email: string;
  cookie: string;
  csrf: string;
}

/** Test users with exactly the permissions a test needs, signed in over HTTP. */
export class Actors {
  private readonly run = newId().slice(-10);
  private seq = 0;
  private passwordHash: string | undefined;
  private readonly app: FastifyInstance;
  private readonly database: Database;

  constructor(app: FastifyInstance, database: Database) {
    this.app = app;
    this.database = database;
  }

  async create(permissions: readonly string[]): Promise<Actor> {
    this.seq += 1;
    const tag = `${this.run}_${String(this.seq)}`;
    this.passwordHash ??= await hashPassword(PASSWORD);
    const db = this.database.client;
    const roleId = newId();
    await db.role.create({ data: { id: roleId, key: `zz_${tag}`, name: 'Test role' } });
    if (permissions.length > 0) {
      await db.rolePermission.createMany({
        data: permissions.map((permissionKey) => ({ roleId, permissionKey })),
      });
    }
    const id = newId();
    const email = `actor${tag}@example.test`;
    await db.user.create({
      data: {
        id,
        email,
        emailNormalized: email,
        displayName: `Actor ${tag}`,
        passwordHash: this.passwordHash,
      },
    });
    await db.userRole.create({ data: { userId: id, roleId } });

    const res = await this.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email, password: PASSWORD },
    });
    const info = sessionInfoSchema.parse(res.json());
    if (info.status !== 'ok') throw new Error(`login for ${email} gave ${info.status}`);
    const cookie = res.cookies.find((c) => c.name === SESSION_COOKIE)?.value ?? '';
    return { id, email, cookie, csrf: info.csrfToken };
  }
}

/** An inject call as `actor` (cookie + CSRF header), or anonymous. */
export function as(actor: Actor | null, options: InjectOptions): InjectOptions {
  if (!actor) return options;
  return {
    ...options,
    cookies: {
      ...(options.cookies as Record<string, string> | undefined),
      [SESSION_COOKIE]: actor.cookie,
    },
    headers: {
      ...(options.headers as Record<string, string> | undefined),
      'x-csrf-token': actor.csrf,
    },
  };
}

/** A multipart/form-data body with one file field. */
export function multipart(
  fileName: string,
  content: Buffer | string,
  field = 'file',
): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----itdesk${newId()}`;
  const payload = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${fileName}"\r\n` +
        'Content-Type: application/octet-stream\r\n\r\n',
    ),
    Buffer.isBuffer(content) ? content : Buffer.from(content),
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  return { payload, headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } };
}
