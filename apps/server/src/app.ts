import { fileURLToPath } from 'node:url';
import helmet from '@fastify/helmet';
import sensible from '@fastify/sensible';
import { pingDatabase, type Database } from '@itdesk/db';
import Fastify, { type FastifyInstance } from 'fastify';
import packageJson from '../package.json' with { type: 'json' };
import type { AppConfig } from './config/env.ts';
import { registerErrorHandling } from './core/errors.ts';
import { registerHealthRoutes, type ReadinessCheck } from './core/health/routes.ts';
import { storageReadinessCheck } from './core/health/storage-check.ts';
import { registerStaticWeb } from './core/static-web.ts';

export interface BuildAppOptions {
  /** The database (created in main.ts). The app pings it in /ready and disconnects it on close. */
  database?: Database;
  /** Extra readiness checks (tests). */
  readinessChecks?: Readonly<Record<string, ReadinessCheck>>;
}

const DEFAULT_WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

/** Build the Fastify app without listening, so tests can use `app.inject()`. */
export async function buildApp(
  config: AppConfig,
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.LOG_LEVEL,
      // Secrets never in logs (AGENTS.md).
      redact: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    },
    trustProxy: true,
  });

  // CSP is tightened per security profile in M12; defaults are a safe start.
  await app.register(helmet);
  await app.register(sensible);
  registerErrorHandling(app);

  const { database } = options;
  if (database) {
    app.addHook('onClose', () => database.disconnect());
  }

  registerHealthRoutes(app, {
    version: packageJson.version,
    readinessChecks: {
      storage: storageReadinessCheck(config.FILE_STORAGE_PATH),
      ...(database ? { database: () => pingDatabase(database) } : {}),
      ...options.readinessChecks,
    },
  });

  await registerStaticWeb(app, config.WEB_DIST_PATH ?? DEFAULT_WEB_DIST);

  return app;
}
