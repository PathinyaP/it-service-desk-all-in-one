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

export interface LanguageRow extends EnabledLanguageRow {
  isEnabled: boolean;
}

export interface LanguageData {
  nativeName: string;
  englishName: string;
  direction: string;
  isEnabled: boolean;
}

const languageSelect = {
  code: true,
  nativeName: true,
  englishName: true,
  direction: true,
  isDefault: true,
  isEnabled: true,
};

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

  allLanguages(): Promise<LanguageRow[]> {
    return this.db.language.findMany({ select: languageSelect, orderBy: { code: 'asc' } });
  }

  language(code: string): Promise<LanguageRow | null> {
    return this.db.language.findUnique({ where: { code }, select: languageSelect });
  }

  async createLanguage(code: string, data: LanguageData): Promise<void> {
    await this.db.language.create({ data: { code, ...data } });
  }

  async updateLanguage(code: string, data: LanguageData): Promise<void> {
    await this.db.language.update({ where: { code }, data });
  }

  /** The language and all its UI text. */
  async deleteLanguage(code: string): Promise<void> {
    await this.transaction(async (tx) => {
      await tx.uiMessage.deleteMany({ where: { locale: code } });
      await tx.language.delete({ where: { code } });
    });
  }

  /** Insert or change UI text of one language, in one transaction. */
  async saveMessages(
    locale: string,
    messages: readonly { namespace: string; key: string; value: string }[],
    updatedBy: string | null,
  ): Promise<void> {
    await this.transaction(async (tx) => {
      for (const { namespace, key, value } of messages) {
        await tx.uiMessage.upsert({
          where: { locale_namespace_key: { locale, namespace, key } },
          create: { id: this.newId(), locale, namespace, key, value, updatedBy },
          update: { value, updatedBy },
        });
      }
    });
  }
}
