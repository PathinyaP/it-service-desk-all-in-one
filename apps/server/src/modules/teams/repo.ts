import { BaseRepository, notDeleted } from '@itdesk/db';

export const TEAMS_KIND = 'TEAMS_WORKFLOW';

export interface WebhookRow {
  id: string;
  name: string;
  isEnabled: boolean;
  /** JSON text `{ url, host }`; `url` is encrypted. */
  config: string;
  updatedAt: Date;
}

export interface WebhookData {
  name: string;
  isEnabled: boolean;
  config: string;
}

const select = { id: true, name: true, isEnabled: true, config: true, updatedAt: true };

/** Teams webhooks (`ChannelConfig` rows of kind `TEAMS_WORKFLOW`) and their delivery log rows. */
export class TeamsRepository extends BaseRepository {
  async webhooks(): Promise<WebhookRow[]> {
    return this.db.channelConfig.findMany({
      where: { kind: TEAMS_KIND, ...notDeleted },
      orderBy: { createdAt: 'asc' },
      select,
    });
  }

  async webhook(id: string): Promise<WebhookRow | null> {
    return this.db.channelConfig.findFirst({
      where: { id, kind: TEAMS_KIND, ...notDeleted },
      select,
    });
  }

  /** The caller picks the id: it is bound into the encrypted URL. */
  async createWebhook(id: string, data: WebhookData): Promise<void> {
    await this.db.channelConfig.create({
      data: { id, kind: TEAMS_KIND, direction: 'OUT', ...data },
    });
  }

  async updateWebhook(id: string, data: WebhookData): Promise<void> {
    await this.db.channelConfig.update({ where: { id }, data });
  }

  async deleteWebhook(id: string, at: Date): Promise<void> {
    await this.db.channelConfig.update({
      where: { id },
      data: { deletedAt: at, isEnabled: false },
    });
  }

  async queueDelivery(data: { recipient: string; event: string }): Promise<string> {
    const id = this.newId();
    await this.db.deliveryLog.create({
      data: { id, channel: 'TEAMS', status: 'QUEUED', ...data },
    });
    return id;
  }

  async deliveryAttempt(
    id: string,
    result: { status: 'SENT'; sentAt: Date } | { status: 'QUEUED' | 'FAILED'; error: string },
  ): Promise<void> {
    await this.db.deliveryLog.update({
      where: { id },
      data: { ...result, attempts: { increment: 1 } },
    });
  }
}
