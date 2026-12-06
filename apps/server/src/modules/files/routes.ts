import { fileViewSchema } from '@itdesk/shared';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../../core/errors.ts';
import type { JobRunner } from '../../core/jobs/runner.ts';
import type { Scheduler } from '../../core/jobs/scheduler.ts';
import { parseInput } from '../../core/validation.ts';
import { requireAuth } from '../identity/routes.ts';
import { principalOf } from '../rbac/guard.ts';
import { FileTooLargeError } from './storage.ts';
import type { FileService } from './service.ts';

declare module '../../core/jobs/runner.ts' {
  interface JobTypes {
    'files.cleanup': Record<string, never>;
  }
}

const idParams = z.object({ id: z.string().min(1).max(64) });

/** `filename*` (RFC 6266/8187) keeps Thai/Japanese names; `filename` is an ASCII fallback. */
export function contentDisposition(kind: 'inline' | 'attachment', fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${kind}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export function registerFileRoutes(app: FastifyInstance, files: FileService): void {
  /** Upload one file (multipart field `file`). It stays private to the uploader until attached. */
  app.post(
    '/api/v1/files',
    {
      config: {
        access: 'authenticated',
        docs: {
          summary: 'Upload a file',
          description:
            'One file in the multipart field `file`. Size and type limits come from the `uploads.*` settings (413 `file_too_large`, 400 `file_type_*`). The file stays private to you until it is attached.',
          tags: ['files'],
          upload: { field: 'file' },
          responses: { 201: { description: 'Stored', schema: fileViewSchema } },
        },
      },
    },
    async (request, reply) => {
      const ctx = requireAuth(request);
      const maxBytes = await files.maxBytes();
      // One byte over the limit reaches storage, which then refuses the file (413) instead of busboy
      // silently cutting it to exactly the limit.
      const part = await request.file({ limits: { fileSize: maxBytes + 1, files: 1 } });
      if (part?.fieldname !== 'file') {
        part?.file.resume();
        throw new AppError(400, 'file_missing', 'Send the file in the "file" field');
      }
      const view = await files.upload(part.file, part.filename, ctx.user.id);
      if (part.file.truncated) throw new FileTooLargeError(maxBytes); // safety net
      return reply.status(201).send(view);
    },
  );

  /**
   * Download with safe headers: images inline, everything else as an attachment; the file gets an
   * empty sandboxed CSP so an uploaded HTML/SVG can never run script on our origin.
   */
  app.get(
    '/api/v1/files/:id',
    {
      config: {
        access: 'authenticated',
        docs: {
          summary: 'Download a file',
          description:
            "Images open inline, everything else downloads. Allowed for the uploader of a pending file, or by the owning record's rules once attached.",
          tags: ['files'],
          params: idParams,
          responses: { 200: { description: 'The file', binary: true } },
        },
      },
    },
    async (request, reply) => {
      const { id } = parseInput(idParams, request.params);
      const { file, stream } = await files.openForDownload(id, await principalOf(request));
      return reply
        .header('content-type', file.contentType)
        .header('content-length', String(file.sizeBytes))
        .header(
          'content-disposition',
          contentDisposition(file.isInline ? 'inline' : 'attachment', file.fileName),
        )
        .header('content-security-policy', "default-src 'none'; sandbox")
        .header('cache-control', 'private, no-store')
        .send(stream);
    },
  );
}

const DAY = 86_400_000;

export function registerFileJobs(
  runner: JobRunner,
  scheduler: Scheduler,
  files: FileService,
): void {
  runner.register('files.cleanup', async () => {
    await files.cleanupPending(new Date(Date.now() - DAY));
  });
  scheduler.every('files.cleanup', DAY / 4, {});
}
