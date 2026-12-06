import { BaseRepository } from '@itdesk/db';

export interface StoredSetting {
  key: string;
  /** JSON text, or a secret-box envelope when `isSecret`. */
  value: string;
  isSecret: boolean;
  updatedAt: Date;
  updatedBy: string | null;
}

/** What the settings service needs from storage (a fake implements it in unit tests). */
export interface SettingsStore {
  findAll(): Promise<StoredSetting[]>;
  upsert(row: Omit<StoredSetting, 'updatedAt'>): Promise<StoredSetting>;
  remove(key: string): Promise<void>;
}

export class SettingsRepository extends BaseRepository implements SettingsStore {
  findAll(): Promise<StoredSetting[]> {
    return this.db.setting.findMany();
  }

  upsert({ key, value, isSecret, updatedBy }: Omit<StoredSetting, 'updatedAt'>) {
    return this.db.setting.upsert({
      where: { key },
      create: { key, value, isSecret, updatedBy },
      update: { value, isSecret, updatedBy },
    });
  }

  async remove(key: string): Promise<void> {
    await this.db.setting.deleteMany({ where: { key } });
  }
}
