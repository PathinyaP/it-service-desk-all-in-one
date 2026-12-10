# modules/files

Uploads and downloads (docs/06-security.md "File uploads"). Bytes live in a `StorageProvider`;
metadata in `Attachment`.

- **Storage**: `LocalStorage` under `FILE_STORAGE_PATH` (keep it outside any web root). Files are
  named by a random key `yyyy/mm/<128-bit hex>`, never by the user's file name; written to `.part`
  first and renamed when complete. S3 / Azure Blob drivers come later behind the same interface.
- **Upload**: `POST /api/v1/files` (signed in; CSRF), multipart field `file`, one file. Checks, in order:
  extension in `uploads.allowedExtensions` and known to `file-types.ts` → size ≤ `uploads.maxSizeMb`
  (413 `file_too_large`) → not empty → first bytes match the extension (`file_type_mismatch`) →
  virus scan by clamd when `uploads.clamavAddress` is set (`clamav.ts`, 422 `file_rejected`; 503
  `scan_unavailable` without a verdict, or without a scanner while `uploads.requireScan` is on). A refused file leaves nothing on
  disk. The stored content type comes from the extension table, never from the browser.
- File names keep Thai/Japanese text; path parts, control and bidi-override characters are removed.
- **Pending uploads**: a new file belongs to entity `Upload` and only its uploader can download it. A
  module attaches it to its record with `AttachmentRepository.attach()`; files never attached are
  deleted after a day (`files.cleanup` job).
- **Download**: `GET /api/v1/files/:id`. Access is decided by the resolver the owning module registered
  with `files.registerAccess(entity, check)`; no resolver or no access → 404. Images are served
  inline, everything else as an attachment (`filename*` keeps the UTF-8 name), with
  `Content-Security-Policy: default-src 'none'; sandbox`, `nosniff` and `Cache-Control: private, no-store`.