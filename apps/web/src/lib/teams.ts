import { teamsWebhookListSchema } from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiGet } from './api.ts';

// Teams webhooks (Admin → Teams webhooks, notification rules).

export const teamsWebhooksQuery = queryOptions({
  queryKey: ['teams-webhooks'],
  queryFn: async ({ signal }) =>
    (await apiGet('/api/v1/teams-webhooks', teamsWebhookListSchema, signal)).items,
});
