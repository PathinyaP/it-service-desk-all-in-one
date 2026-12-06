import { BaseRepository } from '@itdesk/db';

export interface UiMessageRow {
  locale: string;
  namespace: string;
  key: string;
  value: string;
}

export interface EnabledLanguageRow {
  code: string;
  nativeName: string;
  englishName: string;
  direction: string;
  isDefault: boolean;
}

/** `Language` and `UiMessage`: languages and UI text an admin added (docs/07-i18n.md §3). */
export class I18nRepository extends BaseRepository {
  async enabledLanguages(): Promise<EnabledLanguageRow[]> {
    return this.db.language.findMany({
      where: { isEnabled: true },
      select: { code: true, nativeName: true, englishName: true, direction: true, isDefault: true },
      orderBy: { code: 'asc' },
    });
  }

  uiMessages(): Promise<UiMessageRow[]> {
    return this.db.uiMessage.findMany({
      select: { locale: true, namespace: true, key: true, value: true },
    });
  }
}
