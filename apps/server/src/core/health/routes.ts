import {
  healthResponseSchema,
  readyResponseSchema,
  type HealthResponse,
  type ReadyResponse,
} from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';

/** A readiness probe: resolve when healthy, throw with a short, secret-free message when not. */
export type ReadinessCheck = () => Promise<void>;

export interface HealthRoutesOptions {
  version: string;
  readinessChecks: Readonly<Record<string, ReadinessCheck>>;
}

// Bound each check so a hung dependency cannot hang the probe itself.
const CHECK_TIMEOUT_MS = 3000;

async function runCheck(check: ReadinessCheck): Promise<ReadyResponse['checks'][string]> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timed out'));
    }, CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([check(), timeout]);
    return { status: 'ok' };
  } catch (error) {
    return { status: 'fail', detail: error instanceof Error ? error.message : 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Public, unauthenticated probes for Docker/orchestrators. They expose no data beyond
 * version and dependency status, so no permission is required (documented exception).
 */
export function registerHealthRoutes(app: FastifyInstance, options: HealthRoutesOptions): void {
  app.get(
    '/health',
    {
      config: {
        docs: {
          summary: 'Liveness',
          description: 'The process is up. Never touches the database.',
          tags: ['health'],
          responses: { 200: { description: 'Up', schema: healthResponseSchema } },
        },
      },
    },
    (): HealthResponse => ({
      status: 'ok',
      version: options.version,
      uptimeSeconds: Math.round(process.uptime()),
    }),
  );

  app.get(
    '/ready',
    {
      config: {
        docs: {
          summary: 'Readiness',
          description: 'Database and file storage can serve traffic.',
          tags: ['health'],
          responses: {
            200: { description: 'Ready', schema: readyResponseSchema },
            503: { description: 'Not ready (see `checks`)', schema: readyResponseSchema },
          },
        },
      },
    },
    async (_request, reply): Promise<ReadyResponse> => {
      const entries = await Promise.all(
        Object.entries(options.readinessChecks).map(
          async ([name, check]) => [name, await runCheck(check)] as const,
        ),
      );
      const checks = Object.fromEntries(entries);
      const healthy = entries.every(([, result]) => result.status === 'ok');
      void reply.status(healthy ? 200 : 503);
      return { status: healthy ? 'ok' : 'fail', checks };
    },
  );
}
