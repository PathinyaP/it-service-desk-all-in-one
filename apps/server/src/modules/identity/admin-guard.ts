import { BlockList, isIP } from 'node:net';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ForbiddenError } from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import { requireAuth } from './routes.ts';
import type { AuthService } from './service.ts';

/** True when `ip` is in one of the addresses/CIDR ranges. An empty list allows every address. */
export function ipAllowed(ip: string, ranges: readonly string[]): boolean {
  if (ranges.length === 0) return true;
  const list = new BlockList();
  for (const range of ranges) {
    const [address = '', prefix] = range.split('/');
    const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
    if (prefix === undefined) list.addAddress(address, family);
    else list.addSubnet(address, Number(prefix), family);
  }
  return list.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Extra checks on administration (docs/06-security.md §1): the IP allow-list for the admin console
 * and admin APIs, and the password again before an admin change. Both are off until set.
 */
export class AdminGuard {
  private readonly settings: SettingsService;
  private readonly auth: AuthService;

  constructor(settings: SettingsService, auth: AuthService) {
    this.settings = settings;
    this.auth = auth;
  }

  async assertIp(request: FastifyRequest): Promise<void> {
    if (!ipAllowed(request.ip, await this.settings.get('security.admin.allowedIps'))) {
      throw new ForbiddenError('admin_ip_blocked', 'Administration is not allowed from this IP');
    }
  }

  /** For API routes that only administration permissions open. */
  async check(request: FastifyRequest): Promise<void> {
    await this.assertIp(request);
    if (SAFE_METHODS.has(request.method)) return;
    const minutes = await this.settings.get('security.session.adminReauthMinutes');
    if (minutes > 0 && !this.auth.confirmedWithin(requireAuth(request).session, minutes)) {
      throw new ForbiddenError('reauth_required', 'Confirm your password first');
    }
  }

  /** The admin console pages themselves; the APIs behind them are checked separately. */
  registerConsole(app: FastifyInstance): void {
    app.addHook('onRequest', async (request) => {
      if (/^\/admin(?:[/?]|$)/i.test(request.url)) await this.assertIp(request);
    });
  }
}
