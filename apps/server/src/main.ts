// Boot order (docs/02-architecture.md): config → db → plugins → modules → jobs → listen.
// Migrations are applied by `pnpm db:migrate`
// (the Docker image runs it before start), not here.
import { createDatabase, urlMatchesProvider } from '@itdesk/db';
import { buildApp } from './app.ts';
import { ConfigError, loadConfig } from './config/env.ts';

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
    if (!urlMatchesProvider(config.DATABASE_PROVIDER, config.DATABASE_URL)) {
      throw new ConfigError(
        `DATABASE_URL does not match DATABASE_PROVIDER=${config.DATABASE_PROVIDER} (see .env.example)`,
      );
    }
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const database = await createDatabase({
    provider: config.DATABASE_PROVIDER,
    url: config.DATABASE_URL,
  });
  const app = await buildApp(config, { database });

  const shutdown = (signal: string): void => {
    app.log.info({ signal }, 'shutting down');
    app.close().then(
      () => process.exit(0),
      (error: unknown) => {
        app.log.error({ err: error }, 'error during shutdown');
        process.exit(1);
      },
    );
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  await app.listen({ host: config.HOST, port: config.PORT });
  // Jobs start after the server is up; onClose stops them before the DB disconnects.
  app.services?.jobs.start();
  app.services?.scheduler.start();
}

await main();
