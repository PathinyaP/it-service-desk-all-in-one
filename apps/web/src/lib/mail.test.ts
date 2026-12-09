import { mailChannelInputSchema, type MailChannel } from '@itdesk/shared';
import { describe, expect, it } from 'vitest';
import { channelForm, channelInput } from './mail.ts';

describe('channel form', () => {
  it('builds a valid SMTP body with default port and blank secret', () => {
    const form = {
      ...channelForm(null, 'SMTP'),
      name: 'Office relay',
      host: 'smtp.example.com',
      fromAddress: 'IT@Example.com',
    };
    expect(form.port).toBe('587');
    const body = mailChannelInputSchema.parse(channelInput(form));
    expect(body).toMatchObject({
      kind: 'SMTP',
      config: { port: 587, security: 'STARTTLS', password: '', fromAddress: 'it@example.com' },
    });
  });

  it('round-trips a saved Graph channel without its secret', () => {
    const row: MailChannel = {
      id: '1',
      kind: 'GRAPH_MAIL',
      name: 'M365',
      direction: 'IN',
      isEnabled: false,
      config: { tenantId: 't', clientId: 'c', mailbox: 'it@example.com', teamId: 'team-1' },
      secretSet: true,
      updatedAt: '2026-12-09T00:00:00.000Z',
    };
    const body = mailChannelInputSchema.parse(channelInput(channelForm(row)));
    expect(body).toMatchObject({
      kind: 'GRAPH_MAIL',
      direction: 'IN',
      isEnabled: false,
      config: { clientSecret: '', mailbox: 'it@example.com', teamId: 'team-1', categoryId: null },
    });
  });
});
