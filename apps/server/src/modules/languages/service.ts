import {
  compareCatalogues,
  flattenCatalogue,
  I18N_NAMESPACES,
  SOURCE_LOCALE,
  type AdminLanguage,
  type Catalogue,
  type I18nNamespace,
  type LanguageImportResult,
  type languageImportSchema,
  type languageInputSchema,
  type languageUpdateSchema,
  type MissingKey,
} from '@itdesk/shared';
import JSZip from 'jszip';
import type { z } from 'zod';
import { AppError, ConflictError, NotFoundError } from '../../core/errors.ts';
import type { I18nRepository, LanguageRow } from '../../core/i18n/repo.ts';
import type { I18nService } from '../../core/i18n/service.ts';
import type { AuditActor, AuditService } from '../audit/service.ts';

type Input = z.output<typeof languageInputSchema>;
type Update = z.output<typeof languageUpdateSchema>;
type Import = z.output<typeof languageImportSchema>;

/** One unpacked namespace file; larger ones are refused (zip bombs). */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_VALUE_CHARS = 5000;
const LIST_CAP = 100;

export interface DefaultLocale {
  get: () => Promise<string>;
  set: (code: string, actor: AuditActor) => Promise<void>;
}

const invalidPack = (message: string) => new AppError(400, 'language_pack_invalid', message);

/**
 * Admin → Languages (docs/07-i18n.md §3): languages an admin adds (`Language`), their UI text
 * (`UiMessage`, overriding `locales/`) by JSON or language-pack ZIP, export and missing keys.
 * Languages shipped in `locales/` are listed read-only. Every change reloads the I18nService.
 */
export class LanguageAdmin {
  private readonly i18n: I18nService;
  private readonly repo: I18nRepository;
  private readonly audit: AuditService;
  private readonly defaultLocale: DefaultLocale;

  constructor(options: {
    i18n: I18nService;
    repo: I18nRepository;
    audit: AuditService;
    defaultLocale: DefaultLocale;
  }) {
    this.i18n = options.i18n;
    this.repo = options.repo;
    this.audit = options.audit;
    this.defaultLocale = options.defaultLocale;
  }

  async list(): Promise<AdminLanguage[]> {
    const [rows, defaultCode] = await Promise.all([
      this.repo.allLanguages(),
      this.defaultLocale.get(),
    ]);
    const shipped = this.i18n.shippedLanguages();
    const fileItems = shipped.map((meta) => ({
      ...meta,
      source: 'FILE' as const,
      isEnabled: true,
    }));
    const dbItems = rows
      .filter((row) => !shipped.some((meta) => meta.code === row.code))
      .map((row) => ({
        code: row.code,
        nativeName: row.nativeName,
        englishName: row.englishName,
        direction: row.direction === 'rtl' ? ('rtl' as const) : ('ltr' as const),
        source: 'DB' as const,
        isEnabled: row.isEnabled,
      }));
    const total = this.sourceKeyCount();
    return [...fileItems, ...dbItems].map((item) => ({
      ...item,
      isDefault: item.code === defaultCode,
      translated: total - this.missing(item.code).length,
      total,
    }));
  }

  async create(input: Input, actor: AuditActor): Promise<void> {
    const taken =
      this.i18n.shippedLanguages().some((l) => l.code.toLowerCase() === input.code.toLowerCase()) ||
      (await this.repo.allLanguages()).some(
        (l) => l.code.toLowerCase() === input.code.toLowerCase(),
      );
    if (taken) throw new ConflictError('language_exists', 'This language already exists');
    const { code, ...data } = input;
    await this.repo.createLanguage(code, { ...data, isEnabled: false });
    await this.changed(actor, 'language.created', code, { ...data });
  }

  async update(code: string, input: Update, actor: AuditActor): Promise<void> {
    await this.requireOwn(code);
    if (!input.isEnabled && (await this.defaultLocale.get()) === code) {
      throw new ConflictError('in_use', 'The default language cannot be turned off');
    }
    await this.repo.updateLanguage(code, input);
    await this.changed(actor, 'language.updated', code, { ...input });
  }

  async remove(code: string, actor: AuditActor): Promise<void> {
    await this.requireOwn(code);
    if ((await this.defaultLocale.get()) === code) {
      throw new ConflictError('in_use', 'The default language cannot be deleted');
    }
    await this.repo.deleteLanguage(code);
    await this.changed(actor, 'language.deleted', code);
  }

  /** Organisation default (`general.defaultLocale`): a shipped or an enabled language. */
  async makeDefault(code: string, actor: AuditActor): Promise<void> {
    if (!this.i18n.available().includes(code)) {
      throw new AppError(400, 'locale_unavailable', 'Turn the language on first');
    }
    await this.defaultLocale.set(code, actor);
  }

  /**
   * Every namespace, translation over English: a complete file to translate and import again
   * (values still equal to English are not stored on import).
   */
  async export(code: string): Promise<Record<I18nNamespace, Catalogue>> {
    await this.requireAny(code);
    const out = {} as Record<I18nNamespace, Catalogue>;
    for (const namespace of I18N_NAMESPACES) {
      out[namespace] = merge(
        this.i18n.bundle(SOURCE_LOCALE, namespace),
        this.i18n.bundle(code, namespace),
      );
    }
    return out;
  }

  async missingKeys(code: string): Promise<MissingKey[]> {
    await this.requireAny(code);
    return this.missing(code);
  }

  async import(code: string, input: Import, actor: AuditActor): Promise<LanguageImportResult> {
    await this.requireOwn(code);
    const pack = input.format === 'ZIP' ? await readZip(input.content) : readJson(input.content);
    const result: LanguageImportResult = {
      imported: 0,
      unchanged: 0,
      unknownKeys: [],
      placeholderMismatch: [],
    };
    const toSave: { namespace: string; key: string; value: string }[] = [];
    for (const namespace of I18N_NAMESPACES) {
      const catalogue = pack[namespace];
      if (!catalogue) continue;
      const { messages, errors } = flattenCatalogue(catalogue);
      if (errors.length > 0) throw invalidPack(`${namespace}: ${errors.slice(0, 3).join('; ')}`);
      const english = flat(this.i18n.bundle(SOURCE_LOCALE, namespace));
      const current = flat(this.i18n.bundle(code, namespace));
      const diff = compareCatalogues(english, messages);
      const skip = new Set([...diff.extra, ...diff.placeholderMismatch]);
      for (const key of diff.extra) result.unknownKeys.push(`${namespace}:${key}`);
      for (const key of diff.placeholderMismatch) {
        result.placeholderMismatch.push(`${namespace}:${key}`);
      }
      for (const [key, value] of Object.entries(messages)) {
        if (skip.has(key)) continue;
        if (value.length > MAX_VALUE_CHARS) {
          throw invalidPack(`${namespace}:${key}: longer than ${String(MAX_VALUE_CHARS)}`);
        }
        if (value === english[key] || value === current[key] || value.trim() === '') {
          result.unchanged += 1;
          continue;
        }
        toSave.push({ namespace, key, value });
      }
    }
    await this.repo.saveMessages(code, toSave, actor.id);
    result.imported = toSave.length;
    result.unknownKeys = result.unknownKeys.slice(0, LIST_CAP);
    result.placeholderMismatch = result.placeholderMismatch.slice(0, LIST_CAP);
    await this.changed(actor, 'language.imported', code, {
      format: input.format,
      imported: result.imported,
    });
    return result;
  }

  // --- helpers ---

  private sourceKeyCount(): number {
    return I18N_NAMESPACES.reduce(
      (sum, ns) =>
        sum + compareCatalogues(flat(this.i18n.bundle(SOURCE_LOCALE, ns)), {}).missing.length,
      0,
    );
  }

  /** English keys (by plural base) without a translation; none for English itself. */
  private missing(code: string): MissingKey[] {
    if (code === SOURCE_LOCALE) return [];
    return I18N_NAMESPACES.flatMap((namespace) => {
      const english = flat(this.i18n.bundle(SOURCE_LOCALE, namespace));
      const { missing } = compareCatalogues(english, flat(this.i18n.bundle(code, namespace)));
      return missing.map((key) => ({
        namespace,
        key,
        english: english[key] ?? english[`${key}_other`] ?? english[`${key}_one`] ?? '',
      }));
    });
  }

  /** A language added in the admin (shipped ones are changed in `locales/`). */
  private async requireOwn(code: string): Promise<LanguageRow> {
    const row = await this.repo.language(code);
    if (!row || this.i18n.shippedLanguages().some((l) => l.code === code)) {
      throw new NotFoundError('Language not found');
    }
    return row;
  }

  private async requireAny(code: string): Promise<void> {
    if (this.i18n.shippedLanguages().some((l) => l.code === code)) return;
    await this.requireOwn(code);
  }

  private async changed(
    actor: AuditActor,
    action: string,
    code: string,
    details?: Record<string, unknown>,
  ): Promise<void> {
    await this.i18n.loadFromDatabase(this.repo);
    await this.audit.record({
      action,
      actorId: actor.id,
      actorIp: actor.ip,
      entity: 'Language',
      entityId: code,
      ...(details ? { details } : {}),
    });
  }
}

const flat = (catalogue: Catalogue): Record<string, string> => flattenCatalogue(catalogue).messages;

/** Deep copy of `base` with `over` laid on top. */
function merge(base: Catalogue, over: Catalogue): Catalogue {
  const out: Record<string, string | Catalogue> = { ...base };
  for (const [key, value] of Object.entries(over)) {
    const under = out[key];
    out[key] = typeof value === 'object' && typeof under === 'object' ? merge(under, value) : value;
  }
  return out;
}

function namespaceOf(name: string): I18nNamespace | undefined {
  return I18N_NAMESPACES.find((ns) => ns === name);
}

function asCatalogue(value: unknown, where: string): Catalogue {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw invalidPack(`${where}: must be a JSON object`);
  }
  return value as Catalogue;
}

function parse(text: string, where: string): unknown {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
  } catch {
    throw invalidPack(`${where}: not valid JSON`);
  }
}

/** The export format: `{ "<namespace>": { …catalogue } }`. */
export function readJson(text: string): Partial<Record<I18nNamespace, Catalogue>> {
  const root = asCatalogue(parse(text, 'file'), 'file');
  const out: Partial<Record<I18nNamespace, Catalogue>> = {};
  for (const [name, value] of Object.entries(root)) {
    const namespace = namespaceOf(name);
    if (!namespace) throw invalidPack(`Unknown namespace "${name}"`);
    out[namespace] = asCatalogue(value, name);
  }
  return out;
}

/** A language pack: `<namespace>.json` files like `locales/en`, at the root or in one folder. */
export async function readZip(base64: string): Promise<Partial<Record<I18nNamespace, Catalogue>>> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(Buffer.from(base64, 'base64'));
  } catch {
    throw invalidPack('Not a ZIP file');
  }
  const out: Partial<Record<I18nNamespace, Catalogue>> = {};
  for (const entry of Object.values(zip.files)) {
    if (entry.dir) continue;
    const name = entry.name.split('/').pop() ?? '';
    const namespace = name.endsWith('.json') ? namespaceOf(name.slice(0, -5)) : undefined;
    if (!namespace) continue; // _meta.json, README …
    if (out[namespace]) throw invalidPack(`${name} is in the ZIP more than once`);
    out[namespace] = asCatalogue(parse(await unpack(entry), entry.name), entry.name);
  }
  if (Object.keys(out).length === 0) throw invalidPack('No namespace files (common.json …)');
  return out;
}

/** Counts bytes while unpacking: the sizes a ZIP declares can lie. */
function unpack(entry: JSZip.JSZipObject): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = entry.nodeStream('nodebuffer');
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_FILE_BYTES) {
        stream.removeAllListeners('data');
        stream.pause();
        reject(invalidPack(`${entry.name} is larger than 2 MB`));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', () => {
      reject(invalidPack(`${entry.name} could not be unpacked`));
    });
    stream.on('end', () => {
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
  });
}
