import { existsSync } from 'node:fs';
import { join } from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import { PROBLEM_CONTENT_TYPE, sendNotFound } from './errors.ts';

const API_PREFIXES = ['/api/', '/health', '/ready'];

/**
 * Serve the built SPA (apps/web/dist) and fall back to index.html for client-side routes.
 * Unknown API paths still get a problem+json 404.
 */
export async function registerStaticWeb(app: FastifyInstance, distPath: string): Promise<void> {
  const hasSpa = existsSync(join(distPath, 'index.html'));
  if (hasSpa) {
    await app.register(fastifyStatic, { root: distPath, wildcard: false });
  } else {
    app.log.warn('web build not found; run `pnpm build` to serve the SPA');
  }

  app.setNotFoundHandler((request, reply) => {
    const isApi = API_PREFIXES.some((prefix) => request.url.startsWith(prefix));
    if (hasSpa && request.method === 'GET' && !isApi) {
      return reply.sendFile('index.html');
    }
    return reply.status(404).type(PROBLEM_CONTENT_TYPE).send(sendNotFound(request.url));
  });
}
