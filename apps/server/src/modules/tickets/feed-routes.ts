import type { FastifyInstance } from 'fastify';
import type { RouteAccess } from '../rbac/guard.ts';
import { principalOf } from '../rbac/guard.ts';
import type { TicketFeed } from './feed.ts';

const LIVE: RouteAccess = {
  anyOf: ['ticket.read.team', 'ticket.read.all', 'ticket.update.team', 'ticket.update.all'],
};
/** Comment line every 25 s so proxies keep the connection open. */
const HEARTBEAT_MS = 25_000;

/**
 * `GET /api/v1/tickets/live` — server-sent events: `event: ticket`, `data: {"ticketId","kind"}`.
 * The browser refetches what changed through the normal API (and its access checks).
 */
export function registerFeedRoutes(app: FastifyInstance, feed: TicketFeed): void {
  // Open streams, ended when the server stops (else close() waits for every browser).
  const open = new Set<() => void>();
  app.addHook('preClose', (done) => {
    for (const end of open) end();
    done();
  });

  app.get(
    '/api/v1/tickets/live',
    {
      config: {
        access: LIVE,
        docs: {
          tags: ['tickets'],
          summary: 'Live ticket updates (SSE)',
          description:
            '`text/event-stream` of `ticket` events with `{ ticketId, kind }` (created, changed, ' +
            'commented) for tickets you may see. Content is never sent: refetch the ticket.',
          responses: { 200: { description: 'Event stream' } },
        },
      },
    },
    async (request, reply) => {
      const principal = await principalOf(request);
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });
      raw.write('retry: 5000\n\n');
      const unsubscribe = feed.subscribe(principal, (message) => {
        raw.write(`event: ticket\ndata: ${JSON.stringify(message)}\n\n`);
      });
      const heartbeat = setInterval(() => raw.write(': ping\n\n'), HEARTBEAT_MS);
      const close = () => {
        clearInterval(heartbeat);
        unsubscribe();
        open.delete(end);
      };
      const end = () => {
        close();
        raw.end();
      };
      open.add(end);
      request.raw.on('close', close);
    },
  );
}
