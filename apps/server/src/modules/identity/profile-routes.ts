import { notificationPreferencesSchema, profileSchema, profileUpdateSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import type { RouteDocs } from '../../core/openapi/docs.ts';
import { parseInput } from '../../core/validation.ts';
import type { ProfileService } from './profile-service.ts';
import { auditActor, requireAuth } from './routes.ts';

const doc = (docs: Omit<RouteDocs, 'tags'>): RouteDocs => ({ tags: ['profile'], ...docs });
const profile = { description: 'Your profile', schema: profileSchema };
const prefs = { description: 'Your notification switches', schema: notificationPreferencesSchema };

/** `/api/v1/me`: any signed-in user reads and changes their own profile. */
export function registerProfileRoutes(app: FastifyInstance, profiles: ProfileService): void {
  const base = '/api/v1/me';
  app.get(
    base,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Your profile',
          description:
            'Includes department, location, manager, roles and teams (set by an administrator) and the two-step sign-in state. Password and MFA changes use `/auth/password/change` and `/auth/mfa/*`.',
          responses: { 200: profile },
        }),
      },
    },
    (request) => profiles.get(requireAuth(request).user.id),
  );
  app.patch(
    base,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Change your profile',
          description:
            'Only the fields sent change. `locale` must be an available language (400 `locale_unavailable`); `timeZone` an IANA zone.',
          body: profileUpdateSchema,
          responses: { 200: profile },
        }),
      },
    },
    (request) =>
      profiles.update(parseInput(profileUpdateSchema, request.body), auditActor(request)),
  );
  app.get(
    `${base}/notifications`,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Your notification switches',
          description: 'One switch per event and channel; switches never changed are on.',
          responses: { 200: prefs },
        }),
      },
    },
    (request) => profiles.notifications(requireAuth(request).user.id),
  );
  app.put(
    `${base}/notifications`,
    {
      config: {
        access: 'authenticated',
        docs: doc({
          summary: 'Set your notification switches',
          description: 'Send every switch (email and in-app, each event).',
          body: notificationPreferencesSchema,
          responses: { 200: prefs },
        }),
      },
    },
    (request) =>
      profiles.setNotifications(
        parseInput(notificationPreferencesSchema, request.body),
        auditActor(request),
      ),
  );
}
