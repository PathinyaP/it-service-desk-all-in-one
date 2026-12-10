import { databaseProviderSchema, ipRangeSchema } from '@itdesk/shared';
import { z } from 'zod';

/**
 * Bootstrap configuration from environment variables only.
 * Business settings live in the DB `Setting` registry, not here (AGENTS.md).
 */
const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
const NODE_ENVS = ['development', 'production', 'test'] as const;

const envSchema = z.object({
  NODE_ENV: z.enum(NODE_ENVS).default('development'),
  DATABASE_PROVIDER: databaseProviderSchema.default('sqlite'),
  DATABASE_URL: z.string().min(1).default('file:./data/itdesk.db'),
  APP_BASE_URL: z.url().default('http://localhost:8080'),
  // Key material for AES-256-GCM secret settings; 32 chars is the floor, not a target.
  APP_SECRET: z.string().min(32, 'APP_SECRET must be at least 32 characters'),
  HOST: z.string().min(1).default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // Reverse proxies whose X-Forwarded-For is believed. Anyone else could forge their address.
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((list) =>
      list
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .pipe(z.array(ipRangeSchema)),
  FILE_STORAGE_PATH: z.string().min(1).default('./data/files'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  // Optional: where the built SPA lives. Defaults to apps/web/dist.
  WEB_DIST_PATH: z.string().min(1).optional(),
  // Optional: translation files. Defaults to locales/ at the repository root.
  LOCALES_PATH: z.string().min(1).optional(),
});

export type AppConfig = Readonly<z.infer<typeof envSchema>>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Parse and validate env. Messages name the variable but never echo its value (may be secret). */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new ConfigError(`Invalid environment configuration:\n${problems}`);
  }
  return Object.freeze(result.data);
}
