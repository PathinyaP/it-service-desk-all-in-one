import type { Readable } from 'node:stream';
import type { FileView } from '@itdesk/shared';
import { AppError, NotFoundError } from '../../core/errors.ts';
import type { SettingsService } from '../../core/settings/service.ts';
import type { Principal } from '../rbac/principal.ts';
import { cleanFileName, extensionOf, fileKindOf } from './file-types.ts';
import { clamdScanner } from './clamav.ts';
import type { AttachmentRepository, AttachmentRow } from './repo.ts';
import type { StorageProvider } from './storage.ts';

/** Entity of an upload not yet attached to anything; only its uploader can see it. */
export const PENDING_ENTITY = 'Upload';

/** Hard cap for system files (raw emails); their own setting is lower. */
const SYSTEM_FILE_MAX_BYTES = 200 * 1024 * 1024;

export class FileTypeError extends AppError {
  override readonly name = 'FileTypeError';
  constructor(
    code: 'file_type_not_allowed' | 'file_type_mismatch' | 'file_empty',
    message: string,
  ) {
    super(400, code, message);
  }
}

export class FileRejectedError extends AppError {
  override readonly name = 'FileRejectedError';
  constructor() {
    super(422, 'file_rejected', 'The file was rejected by the virus scanner');
  }
}

export class ScanUnavailableError extends AppError {
  override readonly name = 'ScanUnavailableError';
  constructor() {
    super(503, 'scan_unavailable', 'The virus scanner is not available');
  }
}

/**
 * Who may download an attachment of `entity`. Each module that owns attachments registers one
 * (tickets in M5, KB in M8 …). No resolver → nobody (deny by default).
 */
export type AttachmentAccess = (
  principal: Principal,
  attachment: AttachmentRow,
) => Promise<boolean>;

/** Optional virus-scan hook (ClamAV etc., docs/06-security.md). Returns false for infected. */
export type FileScanner = (open: () => Readable) => Promise<boolean>;

/** The API contract lives in packages/shared (`fileViewSchema`). */
export type { FileView };

interface Logger {
  error(obj: object, msg: string): void;
}

export class FileService {
  private readonly repo: AttachmentRepository;
  private readonly storage: StorageProvider;
  private readonly settings: SettingsService;
  private readonly scanner: FileScanner | undefined;
  private readonly log: Logger;
  private readonly access = new Map<string, AttachmentAccess>();

  constructor(options: {
    repo: AttachmentRepository;
    storage: StorageProvider;
    settings: SettingsService;
    logger: Logger;
    scanner?: FileScanner;
  }) {
    this.repo = options.repo;
    this.storage = options.storage;
    this.settings = options.settings;
    this.scanner = options.scanner;
    this.log = options.logger;
    this.registerAccess(PENDING_ENTITY, (principal, attachment) =>
      Promise.resolve(attachment.uploadedById === principal.userId),
    );
  }

  registerAccess(entity: string, check: AttachmentAccess): void {
    if (this.access.has(entity)) throw new Error(`Attachment access already registered: ${entity}`);
    this.access.set(entity, check);
  }

  /** Bytes the upload route may accept (from settings), for the multipart limit. */
  async maxBytes(): Promise<number> {
    return (await this.settings.get('uploads.maxSizeMb')) * 1024 * 1024;
  }

  /** Store an upload as pending; a module attaches it to its record later. */
  async upload(source: Readable, rawName: string, uploaderId: string): Promise<FileView> {
    const fileName = cleanFileName(rawName);
    const extension = extensionOf(fileName);
    const allowed = await this.settings.get('uploads.allowedExtensions');
    const kind = fileKindOf(extension);
    if (!kind || !allowed.includes(extension)) {
      source.resume(); // drain the rest of the upload
      throw new FileTypeError('file_type_not_allowed', 'This file type is not allowed');
    }

    const stored = await this.storage.put(source, await this.maxBytes());
    try {
      if (stored.sizeBytes === 0) throw new FileTypeError('file_empty', 'The file is empty');
      if (!kind.matches(stored.head)) {
        throw new FileTypeError('file_type_mismatch', 'The file content does not match its type');
      }
      await this.scan(stored.key);
    } catch (error) {
      await this.storage.remove(stored.key);
      throw error;
    }

    const row = await this.repo.create({
      entity: PENDING_ENTITY,
      entityId: uploaderId,
      fileName,
      contentType: kind.contentType,
      sizeBytes: stored.sizeBytes,
      storageKey: stored.key,
      sha256: stored.sha256,
      isInline: kind.inline === true,
      uploadedById: uploaderId,
    });
    return toView(row);
  }

  /** No verdict means no file: a scanner that is down or missing (when required) refuses uploads. */
  private async scan(storageKey: string): Promise<void> {
    const address = await this.settings.get('uploads.clamavAddress');
    const scanner = this.scanner ?? (address ? clamdScanner(address) : undefined);
    if (!scanner) {
      if (await this.settings.get('uploads.requireScan')) throw new ScanUnavailableError();
      return;
    }
    let clean: boolean;
    try {
      clean = await scanner(() => this.storage.open(storageKey));
    } catch (error) {
      this.log.error({ err: error }, 'virus scan failed; upload refused');
      throw new ScanUnavailableError();
    }
    if (!clean) throw new FileRejectedError();
  }

  /**
   * A file the system received (a raw email), attached to its record at once. Not a user upload,
   * so the upload type list and size setting do not apply; the caller limits the size.
   */
  async storeSystem(
    source: Readable,
    file: { fileName: string; contentType: string },
    to: { entity: string; entityId: string },
  ): Promise<string> {
    const stored = await this.storage.put(source, SYSTEM_FILE_MAX_BYTES);
    const row = await this.repo.create({
      entity: to.entity,
      entityId: to.entityId,
      fileName: cleanFileName(file.fileName),
      contentType: file.contentType,
      sizeBytes: stored.sizeBytes,
      storageKey: stored.key,
      sha256: stored.sha256,
      isInline: false,
      uploadedById: null,
    });
    return row.id;
  }

  /** Contents of a stored file for server-side use (no access check: never for a request). */
  async readSystem(id: string): Promise<Buffer | null> {
    const file = await this.repo.findById(id);
    if (!file) return null;
    const chunks: Buffer[] = [];
    for await (const chunk of this.storage.open(file.storageKey)) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  /** 404 for missing rows and for rows the caller may not see (no existence leak). */
  async openForDownload(
    id: string,
    principal: Principal,
  ): Promise<{ file: AttachmentRow; stream: Readable }> {
    const file = await this.repo.findById(id);
    const check = file ? this.access.get(file.entity) : undefined;
    if (!file || !check || !(await check(principal, file))) throw new NotFoundError();
    return { file, stream: this.storage.open(file.storageKey) };
  }

  /** True when every id is a pending upload of `uploaderId` (so it may be attached by them). */
  async ownsPending(ids: readonly string[], uploaderId: string): Promise<boolean> {
    const unique = [...new Set(ids)];
    const rows = await this.repo.pendingOf(unique, {
      entity: PENDING_ENTITY,
      entityId: uploaderId,
    });
    return rows.length === unique.length;
  }

  /** Move the uploader's pending files to the record they belong to. */
  async attachPending(
    ids: readonly string[],
    uploaderId: string,
    to: { entity: string; entityId: string },
  ): Promise<void> {
    await this.repo.attachMany(
      [...new Set(ids)],
      { entity: PENDING_ENTITY, entityId: uploaderId },
      to,
    );
  }

  /** Attachments of several records, grouped by record id. */
  async viewsFor(entity: string, entityIds: readonly string[]): Promise<Map<string, FileView[]>> {
    const out = new Map<string, FileView[]>();
    for (const row of await this.repo.listFor(entity, entityIds)) {
      out.set(row.entityId, [...(out.get(row.entityId) ?? []), toView(row)]);
    }
    return out;
  }

  /** Remove pending uploads nobody attached within a day (bytes and row). */
  async cleanupPending(before: Date): Promise<number> {
    const orphans = await this.repo.findOrphans(PENDING_ENTITY, before);
    for (const orphan of orphans) {
      await this.storage.remove(orphan.storageKey);
      await this.repo.deleteById(orphan.id);
    }
    return orphans.length;
  }
}

function toView(row: AttachmentRow): FileView {
  return {
    id: row.id,
    fileName: row.fileName,
    contentType: row.contentType,
    sizeBytes: row.sizeBytes,
  };
}
