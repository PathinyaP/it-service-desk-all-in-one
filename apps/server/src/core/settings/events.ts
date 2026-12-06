import type { SettingChange } from './service.ts';

declare module '../events/bus.ts' {
  interface DomainEvents {
    /** A setting was stored or reset; secrets are already masked. */
    'settings.changed': SettingChange;
  }
}
