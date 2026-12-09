import {
  deliveryLogEntrySchema,
  inAppListSchema,
  notificationPreviewSchema,
  notificationRuleSchema,
  notificationTemplateSchema,
  NOTIFY_VARIABLES,
  type DELIVERY_STATUSES,
  type NotifyChannel,
  type NotifyEvent,
  type NotifyRecipient,
} from '@itdesk/shared';
import { queryOptions, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { z } from 'zod';
import { apiGet, apiSend } from './api.ts';
import { t } from './i18n.ts';

// Notifications (FR-NTF-1/2): the bell, and Admin → rules, templates, delivery log.

export const inboxQuery = queryOptions({
  queryKey: ['notifications'],
  queryFn: ({ signal }) => apiGet('/api/v1/notifications', inAppListSchema, signal),
  // The live stream refreshes it; polling is the fallback when the stream is down.
  refetchInterval: 120_000,
});

export const markRead = (id: string) => apiSend('POST', `/api/v1/notifications/${id}/read`);
export const markAllRead = () => apiSend('POST', '/api/v1/notifications/read-all');

/** Refetch the bell when the server pushes a new notification (server-sent events). */
export function useInboxLive(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    const source = new EventSource('/api/v1/notifications/live');
    const refresh = () => void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    source.addEventListener('notification', refresh);
    return () => {
      source.close();
    };
  }, [queryClient]);
}

export const rulesQuery = queryOptions({
  queryKey: ['notification-rules'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/notification-rules', z.array(notificationRuleSchema), signal),
});

export const templatesQuery = queryOptions({
  queryKey: ['notification-templates'],
  queryFn: ({ signal }) =>
    apiGet('/api/v1/notification-templates', z.array(notificationTemplateSchema), signal),
});

const templateUrl = (key: TemplateKey) =>
  `/api/v1/notification-templates/${key.event}/${key.channel}/${key.locale}`;

export interface TemplateKey {
  event: NotifyEvent;
  channel: NotifyChannel;
  locale: string;
}

export const saveTemplate = (key: TemplateKey, body: { subject: string; body: string }) =>
  apiSend('PUT', templateUrl(key), body);
export const resetTemplate = (key: TemplateKey) => apiSend('DELETE', templateUrl(key));
export const previewTemplate = (key: TemplateKey, body: { subject: string; body: string }) =>
  apiSend(
    'POST',
    '/api/v1/notification-templates/preview',
    { ...key, ...body },
    notificationPreviewSchema,
  );

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const deliveriesQuery = (status: DeliveryStatus | '') =>
  queryOptions({
    queryKey: ['notification-deliveries', status],
    queryFn: ({ signal }) =>
      apiGet(
        `/api/v1/notification-deliveries${status ? `?status=${status}` : ''}`,
        z.array(deliveryLogEntrySchema),
        signal,
      ),
  });

/** `{{ticket.number}}, …` for the template help text. */
export const variablesOf = (event: NotifyEvent): string =>
  ['org.name', ...NOTIFY_VARIABLES[event]].map((v) => `{{${v}}}`).join(', ');

export const eventLabel = (event: string): string => t(`admin:notify.event.${event}`);
export const recipientLabel = (r: NotifyRecipient): string => t(`admin:notify.recipient.${r}`);
export const channelLabel = (c: string): string => t(`admin:notify.channel.${c}`);
export const deliveryStatusLabel = (s: DeliveryStatus): string => t(`admin:notify.status.${s}`);
