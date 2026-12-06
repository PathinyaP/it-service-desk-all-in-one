import {
  defaultNotificationPreferences,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  notificationPreferenceKey,
  type NotificationPreferences,
  type Profile,
  type profileUpdateSchema,
} from '@itdesk/shared';
import type { z } from 'zod';
import { AppError, NotFoundError } from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';
import { changes } from '../org/service.ts';
import type { ProfileData, ProfileRepository } from './profile-repo.ts';
import type { IdentityRepository } from './repo.ts';

export interface ProfileServiceOptions {
  repo: ProfileRepository;
  identity: IdentityRepository;
  settings: SettingsService;
  audit: AuditService;
  /** Languages users may choose (`I18nService.available()`). */
  locales: () => readonly string[];
}

const NOTIFY_PREFIX = 'notify.';

/** The signed-in user's own profile (FR-ADM-2 self-service): details, language, zone, alerts. */
export class ProfileService {
  private readonly repo: ProfileRepository;
  private readonly identity: IdentityRepository;
  private readonly settings: SettingsService;
  private readonly audit: AuditService;
  private readonly locales: () => readonly string[];

  constructor(options: ProfileServiceOptions) {
    this.repo = options.repo;
    this.identity = options.identity;
    this.settings = options.settings;
    this.audit = options.audit;
    this.locales = options.locales;
  }

  async get(userId: string): Promise<Profile> {
    const row = await this.repo.find(userId);
    if (!row) throw new NotFoundError();
    const mfaEnrolled = (await this.identity.findConfirmedMfa(userId)) !== null;
    const required = await this.settings.get('security.mfa.requiredRoles');
    return {
      ...row,
      mfaEnrolled,
      mfaRequired: row.roles.some((role) => required.includes(role.key)),
      recoveryCodesLeft: mfaEnrolled ? await this.identity.countUnusedRecoveryCodes(userId) : 0,
    };
  }

  async update(input: z.infer<typeof profileUpdateSchema>, actor: AuditActor): Promise<Profile> {
    const before = await this.repo.find(actor.id);
    if (!before) throw new NotFoundError();
    if (input.locale !== undefined && !this.locales().includes(input.locale)) {
      throw new AppError(400, 'locale_unavailable', 'This language is not available');
    }
    const data: Partial<ProfileData> = input;
    const diff = changes(before, data);
    if (Object.keys(diff).length > 0) {
      await this.repo.update(actor.id, data);
      await this.audit.record({
        action: 'user.profile_updated',
        actorId: actor.id,
        actorIp: actor.ip,
        entity: 'user',
        entityId: actor.id,
        details: diff,
      });
    }
    return this.get(actor.id);
  }

  /** Every switch; one not stored yet is on (the default). */
  async notifications(userId: string): Promise<NotificationPreferences> {
    const stored = await this.repo.preferences(userId, NOTIFY_PREFIX);
    const prefs = defaultNotificationPreferences();
    for (const channel of NOTIFICATION_CHANNELS) {
      for (const event of NOTIFICATION_EVENTS) {
        const value = stored.get(notificationPreferenceKey(channel, event));
        if (value === 'true' || value === 'false') prefs[channel][event] = value === 'true';
      }
    }
    return prefs;
  }

  async setNotifications(
    prefs: NotificationPreferences,
    actor: AuditActor,
  ): Promise<NotificationPreferences> {
    const entries = NOTIFICATION_CHANNELS.flatMap((channel) =>
      NOTIFICATION_EVENTS.map(
        (event) =>
          [notificationPreferenceKey(channel, event), JSON.stringify(prefs[channel][event])] as [
            string,
            string,
          ],
      ),
    );
    await this.repo.setPreferences(actor.id, entries);
    return this.notifications(actor.id);
  }
}
