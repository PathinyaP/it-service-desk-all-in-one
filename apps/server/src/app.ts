import { fileURLToPath } from 'node:url';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import sensible from '@fastify/sensible';
import { pingDatabase, type Database } from '@itdesk/db';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import packageJson from '../package.json' with { type: 'json' };
import type { AppConfig } from './config/env.ts';
import { createSecretBox, deriveKey } from './core/crypto/secret-box.ts';
import { AppError, registerErrorHandling } from './core/errors.ts';
import { registerHealthRoutes, type ReadinessCheck } from './core/health/routes.ts';
import { storageReadinessCheck } from './core/health/storage-check.ts';
import { SettingsRepository } from './core/settings/repo.ts';
import { SettingsService } from './core/settings/service.ts';
import { registerStaticWeb } from './core/static-web.ts';
import { IdentityRepository } from './modules/identity/repo.ts';
import { registerIdentityRoutes } from './modules/identity/routes.ts';
import { registerAccessControl } from './modules/rbac/guard.ts';
import { RbacRepository } from './modules/rbac/repo.ts';
import {
  AuthService,
  type AuthEvent,
  type PasswordResetMailer,
} from './modules/identity/service.ts';

export interface BuildAppOptions {
  /** The database (created in main.ts). The app pings it in /ready and disconnects it on close. */
  database?: Database;
  /** Extra readiness checks (tests). */
  readinessChecks?: Readonly<Record<string, ReadinessCheck>>;
  /** Password reset delivery. Default: warn that email is not configured (channel arrives in M10). */
  passwordResetMailer?: PasswordResetMailer;
  /** Auth security events. Default: structured log line (the audit log subscribes in M2). */
  onAuthEvent?: (event: AuthEvent) => void;
  /** Override auth rate limits (tests). */
  authRateLimits?: { login: number; reset: number };
}

/** Services built at boot; tests read them via `app.services`. */
export interface AppServices {
  settings: SettingsService;
  auth: AuthService;
}

declare module 'fastify' {
  interface FastifyInstance {
    services: AppServices | null;
  }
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
      redact: [
        'req.headers.authorization',
        'req.headers.cookie',
        'req.headers["x-csrf-token"]',
        'res.headers["set-cookie"]',
      ],
    },
    trustProxy: true,
  });

  // CSP is tightened per security profile in M12; defaults are a safe start.
  await app.register(helmet);
  await app.register(sensible);
  await app.register(cookie);
  // Opt-in per route (login, MFA, password reset); public endpoints add theirs later.
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: (_request, context) =>
      new AppError(429, 'rate_limited', 'Too many requests, try again later', {
        retryAfterSeconds: Math.ceil(context.ttl / 1000),
      }),
  });
  registerErrorHandling(app);

  const { database } = options;
  app.decorate('services', null);
  if (database) {
    app.addHook('onClose', () => database.disconnect());
    app.services = registerModules(app, config, database, options);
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

function registerModules(
  app: FastifyInstance,
  config: AppConfig,
  database: Database,
  options: BuildAppOptions,
): AppServices {
  const settings = new SettingsService({
    store: new SettingsRepository(database),
    secretBox: createSecretBox(config.APP_SECRET, 'settings'),
    logger: app.log,
  });
  const auth = new AuthService({
    repo: new IdentityRepository(database),
    settings,
    mfaBox: createSecretBox(config.APP_SECRET, 'mfa'),
    mailer: options.passwordResetMailer ?? emailNotConfigured(app.log),
    appBaseUrl: config.APP_BASE_URL,
    onEvent:
      options.onAuthEvent ??
      ((event) => {
        app.log.info({ authEvent: event }, 'auth event');
      }),
  });
  // Before any route: API routes without config.access fail at startup.
  registerAccessControl(app, new RbacRepository(database));
  registerIdentityRoutes(app, {
    auth,
    csrfKey: deriveKey(config.APP_SECRET, 'csrf'),
    secureCookies: config.APP_BASE_URL.startsWith('https://'),
    ...(options.authRateLimits ? { rateLimits: options.authRateLimits } : {}),
  });
  return { settings, auth };
}

function emailNotConfigured(log: FastifyBaseLogger): PasswordResetMailer {
  return () => {
    // Never log the link: it is a credential.
    log.warn('password reset requested but no email channel is configured yet');
    return Promise.resolve();
  };
}
