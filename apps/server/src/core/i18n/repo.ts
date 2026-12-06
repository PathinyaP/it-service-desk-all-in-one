import { BaseRepository } from '@itdesk/db';

export interface UiMessageRow {
  locale: string;
  namespace: string;
  key: string;
  value: string;
}

/** `Language` and `UiMessage`: languages and UI text an admin added (docs/07-i18n.md §3). */
export class I18nRepository extends BaseRepository {
  async enabledLanguages(): Promise<{ code: string; isDefault: boolean }[]> {
    return this.db.language.findMany({
      where: { isEnabled: true },
      select: { code: true, isDefault: true },
      orderBy: { code: 'asc' },
    });
  }

  uiMessages(): Promise<UiMessageRow[]> {
    return this.db.uiMessage.findMany({
      select: { locale: true, namespace: true, key: true, value: true },
    });
  }
}
