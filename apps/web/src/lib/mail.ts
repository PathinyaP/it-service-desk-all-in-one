import {
  inboundListSchema,
  mailChannelListSchema,
  mailTestResultSchema,
  type InboundStatus,
  type MailChannel,
  type MailChannelInput,
  type MailChannelKind,
  type MailDirection,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { apiGet, apiSend } from './api.ts';

// Email channels (Admin → Email channels, setup wizard) and received mail (Agent → Received mail).

export const mailChannelsQuery = queryOptions({
  queryKey: ['mail-channels'],
  queryFn: async ({ signal }) =>
    (await apiGet('/api/v1/mail-channels', mailChannelListSchema, signal)).items,
});

export function inboundQuery(status: InboundStatus | '') {
  return queryOptions({
    queryKey: ['mail-inbound', status],
    queryFn: async ({ signal }) =>
      (
        await apiGet(
          `/api/v1/mail-inbound${status ? `?status=${status}` : ''}`,
          inboundListSchema,
          signal,
        )
      ).items,
  });
}

export const createChannel = (body: MailChannelInput) =>
  apiSend('POST', '/api/v1/mail-channels', body);

export const testChannel = (id: string, to: string) =>
  apiSend('POST', `/api/v1/mail-channels/${id}/test`, to ? { to } : {}, mailTestResultSchema);

export const acceptInbound = (id: string) => apiSend('POST', `/api/v1/mail-inbound/${id}/accept`);
export const discardInbound = (id: string) => apiSend('POST', `/api/v1/mail-inbound/${id}/discard`);

/** Every field of the channel form as text/flags; `channelInput` turns it into the API body. */
export interface ChannelForm {
  kind: MailChannelKind;
  name: string;
  isEnabled: boolean;
  direction: MailDirection;
  host: string;
  port: string;
  security: 'TLS' | 'STARTTLS' | 'NONE';
  tls: boolean;
  username: string;
  /** Empty keeps the stored secret. */
  secret: string;
  fromAddress: string;
  fromName: string;
  address: string;
  folder: string;
  processedFolder: string;
  tenantId: string;
  clientId: string;
  mailbox: string;
  teamId: string;
  categoryId: string;
}

const DEFAULT_PORT: Record<MailChannelKind, string> = { SMTP: '587', IMAP: '993', GRAPH_MAIL: '' };

export function channelForm(row: MailChannel | null, kind: MailChannelKind = 'SMTP'): ChannelForm {
  const c = row?.config ?? {};
  const text = (key: string, fallback = '') => {
    const value = c[key];
    return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
  };
  const k = row?.kind ?? kind;
  return {
    kind: k,
    name: row?.name ?? '',
    isEnabled: row?.isEnabled ?? true,
    direction: row?.direction ?? 'BOTH',
    host: text('host'),
    port: text('port', DEFAULT_PORT[k]),
    security: text('security', 'STARTTLS') as ChannelForm['security'],
    tls: c.tls !== false,
    username: text('username'),
    secret: '',
    fromAddress: text('fromAddress'),
    fromName: text('fromName'),
    address: text('address'),
    folder: text('folder', 'INBOX'),
    processedFolder: text('processedFolder', 'Processed'),
    tenantId: text('tenantId'),
    clientId: text('clientId'),
    mailbox: text('mailbox'),
    teamId: text('teamId'),
    categoryId: text('categoryId'),
  };
}

/** The API body for the chosen kind (the server validates it again). */
export function channelInput(form: ChannelForm): MailChannelInput {
  const base = { name: form.name.trim(), isEnabled: form.isEnabled };
  const routing = { teamId: form.teamId || null, categoryId: form.categoryId || null };
  switch (form.kind) {
    case 'SMTP':
      return {
        ...base,
        kind: 'SMTP',
        config: {
          host: form.host,
          port: Number(form.port),
          security: form.security,
          username: form.username,
          password: form.secret,
          fromAddress: form.fromAddress,
          fromName: form.fromName,
        },
      };
    case 'IMAP':
      return {
        ...base,
        kind: 'IMAP',
        config: {
          host: form.host,
          port: Number(form.port),
          tls: form.tls,
          username: form.username,
          password: form.secret,
          address: form.address,
          folder: form.folder,
          processedFolder: form.processedFolder,
          ...routing,
        },
      };
    case 'GRAPH_MAIL':
      return {
        ...base,
        kind: 'GRAPH_MAIL',
        direction: form.direction,
        config: {
          tenantId: form.tenantId,
          clientId: form.clientId,
          clientSecret: form.secret,
          mailbox: form.mailbox,
          fromName: form.fromName,
          ...routing,
        },
      };
  }
}
