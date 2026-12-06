import type { EventBus } from '../../core/events/bus.ts';
import '../../core/settings/events.ts';
import '../identity/events.ts';
import type { AuditService } from './service.ts';

/** Turn security-relevant domain events into audit rows (docs/06-security.md §2 list). */
export function subscribeAudit(bus: EventBus, audit: AuditService): void {
  bus.on('settings.changed', (change) =>
    audit.record({
      action: change.kind === 'set' ? 'settings.update' : 'settings.reset',
      actorId: change.actorId,
      actorIp: change.actorIp,
      entity: 'Setting',
      entityId: change.key,
      details: { oldValue: change.oldValue, newValue: change.newValue, secret: change.secret },
    }),
  );

  bus.on('auth.event', (event) =>
    audit.record({
      action: `auth.${event.type}`,
      actorId: event.userId,
      actorIp: event.ip,
      entity: event.userId ? 'User' : null,
      entityId: event.userId,
      ...(event.reason ? { details: { reason: event.reason } } : {}),
    }),
  );
}
