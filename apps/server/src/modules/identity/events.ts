import type { AuthEvent } from './service.ts';

declare module '../../core/events/bus.ts' {
  interface DomainEvents {
    /** Sign-in, MFA and password events (no secrets). */
    'auth.event': AuthEvent;
  }
}
