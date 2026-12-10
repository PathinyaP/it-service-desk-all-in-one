import { isAdminOnly, type Permission } from '@itdesk/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ForbiddenError } from '../../core/errors.ts';
import { requireAuth } from '../identity/routes.ts';
import { loadPrincipal, type Principal } from './principal.ts';
import type { RbacRepository } from './repo.ts';

/**
 * What a route needs (docs/06-security.md: "every route declares required permission"):
 * - `public` — no session needed (login, password reset).
 * - `session` — any session, also half-signed-in ones; the handler narrows with `requireAuth()`.
 * - `authenticated` — fully signed in; the handler acts on the user's own data only.
 * - a permission key, or `{ anyOf: [...] }` — fully signed in and holding it.
 * Row-level scope is checked again in the service (`Principal.assertCanReach`).
 */
export type RouteAccess =
  'public' | 'session' | 'authenticated' | Permission | { anyOf: readonly Permission[] };

declare module 'fastify' {
  interface FastifyContextConfig {
    access?: RouteAccess;
    /** Administration although its permission list is wider (settings); see `isAdminOnly`. */
    admin?: boolean;
  }
  interface FastifyRequest {
    /** Cached by `principalOf`. */
    principalPromise: Promise<Principal> | null;
  }
}

/** All routes under `prefix` (a plugin such as the API docs UI) get `access`. */
export interface AccessMount {
  prefix: string;
  access: RouteAccess;
}

export class MissingRouteAccessError extends Error {
  override readonly name = 'MissingRouteAccessError';
}

/** The caller's permissions and teams, loaded at most once per request. */
export function principalOf(request: FastifyRequest): Promise<Principal> {
  const ctx = requireAuth(request);
  const repo = request.server.rbacRepo;
  request.principalPromise ??= loadPrincipal(repo, ctx.user.id);
  return request.principalPromise;
}

declare module 'fastify' {
  interface FastifyInstance {
    rbacRepo: RbacRepository;
  }
}

/**
 * Must be registered before any API route: routes under `/api/` without `config.access` make the
 * app fail at startup (deny by default — a forgotten declaration never ships open).
 */
export function registerAccessControl(
  app: FastifyInstance,
  repo: RbacRepository,
  mounts: readonly AccessMount[] = [],
  adminCheck?: (request: FastifyRequest) => Promise<void>,
): void {
  app.decorate('rbacRepo', repo);
  app.decorateRequest('principalPromise', null);

  app.addHook('onRoute', (route) => {
    if (!route.url.startsWith('/api/')) return;
    const mount = mounts.find(
      (m) => route.url === m.prefix || route.url.startsWith(m.prefix + '/'),
    );
    if (mount) {
      // Third-party plugin routes cannot set config; the mount decides (and cannot be overridden).
      route.config = { ...route.config, access: mount.access };
      return;
    }
    if (route.config?.access === undefined) {
      throw new MissingRouteAccessError(
        `Route ${String(route.method)} ${route.url} must declare config.access`,
      );
    }
  });

  app.addHook('preHandler', async (request) => {
    const access = request.routeOptions.config.access;
    if (access === undefined || access === 'public' || access === 'session') return;
    requireAuth(request);
    if (access === 'authenticated') return;
    const principal = await principalOf(request);
    const needed = typeof access === 'string' ? [access] : access.anyOf;
    if (!principal.hasAny(needed)) throw new ForbiddenError();
    if (request.routeOptions.config.admin === true || isAdminOnly(needed)) {
      await adminCheck?.(request);
    }
  });
}
