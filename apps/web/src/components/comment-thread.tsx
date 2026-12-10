import type { FileView, TicketComment } from '@itdesk/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Paperclip, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { FormError } from '@/components/form-error';
import { RichTextEditor } from '@/components/rich-text-editor';
import { Button } from '@/components/ui/button';
import { cannedQuery, renderCanned } from '@/lib/canned';
import { t } from '@/lib/i18n';
import {
  commentsQuery,
  fileUrl,
  formatBytes,
  isEmptyHtml,
  postComment,
  searchPeople,
  uploadFile,
} from '@/lib/tickets';
import { cn } from '@/lib/utils';

interface Props {
  ticketId: string;
  /** Agent view: internal notes and @mentions. */
  desk: boolean;
  /** Final / merged tickets take no replies. */
  readOnly?: boolean;
  /** Text to put in the reply box (canned response). */
  draft?: { html: string; nonce: number } | undefined;
  onSent?: () => void;
}

/** Conversation of a ticket with the reply box (FR-TKT-4). Comment HTML is sanitised by the API. */
export function CommentThread({ ticketId, desk, readOnly = false, draft, onSent }: Props) {
  const comments = useQuery(commentsQuery(ticketId));
  return (
    <section aria-label={t('common:conversation.title')} className="flex flex-col gap-3">
      {comments.isPending && (
        <p className="text-sm text-muted-foreground">{t('common:status.loading')}</p>
      )}
      {comments.isError && <FormError error={comments.error} />}
      {comments.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('common:conversation.empty')}</p>
      )}
      <ol className="flex flex-col gap-3">
        {comments.data?.map((comment) => (
          <li key={comment.id}>
            <CommentCard comment={comment} />
          </li>
        ))}
      </ol>
      {!readOnly && (
        <ReplyBox ticketId={ticketId} desk={desk} draft={draft} {...(onSent ? { onSent } : {})} />
      )}
    </section>
  );
}

function CommentCard({ comment }: { comment: TicketComment }) {
  const internal = comment.visibility === 'INTERNAL';
  return (
    <article
      className={cn(
        'rounded-md border p-3',
        internal && 'border-amber-300 bg-amber-50 dark:border-amber-700 dark:bg-amber-950/40',
        comment.fromRequester && 'bg-muted/50',
      )}
    >
      <header className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="font-medium text-foreground">
          {comment.author?.displayName ?? t('common:conversation.system')}
        </span>
        {internal && (
          <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400">
            <Lock className="size-3" aria-hidden />
            {t('common:conversation.internal')}
          </span>
        )}
        <time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleString()}</time>
      </header>
      {/* Sanitised on the server (allow-list, core/html.ts). */}
      <div className="rich-text text-sm" dangerouslySetInnerHTML={{ __html: comment.bodyHtml }} />
      {comment.attachments.length > 0 && <FileList files={comment.attachments} />}
    </article>
  );
}

export function FileList({ files }: { files: readonly FileView[] }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-2">
      {files.map((file) => (
        <li key={file.id}>
          <a
            href={fileUrl(file.id)}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded border px-2 py-1 text-xs hover:bg-accent"
          >
            <Paperclip className="size-3" aria-hidden />
            {file.fileName}
            <span className="text-muted-foreground">{formatBytes(file.sizeBytes)}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

/** Upload picker for a form: keeps the uploaded (pending) files until the form is sent. */
export function useUploads() {
  const [files, setFiles] = useState<FileView[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const add = async (list: FileList | null) => {
    if (!list) return;
    setBusy(true);
    setError(null);
    try {
      for (const file of Array.from(list)) {
        const view = await uploadFile(file);
        setFiles((current) => [...current, view]);
      }
    } catch (caught) {
      setError(caught);
    } finally {
      setBusy(false);
    }
  };
  const remove = (id: string) => {
    setFiles((current) => current.filter((f) => f.id !== id));
  };
  const clear = () => {
    setFiles([]);
  };
  return { files, error, busy, add, remove, clear };
}

export function UploadButton({ uploads }: { uploads: ReturnType<typeof useUploads> }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          void uploads.add(event.target.files).then(() => {
            if (input.current) input.current.value = '';
          });
        }}
      />
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={uploads.busy}
        onClick={() => input.current?.click()}
      >
        <Paperclip />
        {uploads.busy ? t('common:conversation.uploading') : t('common:conversation.attach')}
      </Button>
      {uploads.files.map((file) => (
        <span
          key={file.id}
          className="inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs"
        >
          {file.fileName}
          <button
            type="button"
            className="inline-flex size-6 items-center justify-center"
            aria-label={t('common:conversation.removeFile', { name: file.fileName })}
            onClick={() => {
              uploads.remove(file.id);
            }}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {uploads.error !== null && <FormError error={uploads.error} />}
    </div>
  );
}

function ReplyBox({
  ticketId,
  desk,
  draft,
  onSent,
}: {
  ticketId: string;
  desk: boolean;
  draft: { html: string; nonce: number } | undefined;
  onSent?: () => void;
}) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [internal, setInternal] = useState(false);
  const [seenDraft, setSeenDraft] = useState<number | null>(null);
  const uploads = useUploads();
  if (draft && draft.nonce !== seenDraft) {
    setSeenDraft(draft.nonce);
    setBody((current) => (isEmptyHtml(current) ? draft.html : `${current}${draft.html}`));
  }

  const send = useMutation({
    mutationFn: () =>
      postComment(ticketId, {
        bodyHtml: body,
        visibility: internal ? 'INTERNAL' : 'PUBLIC',
        attachmentIds: uploads.files.map((f) => f.id),
      }),
    onSuccess: async () => {
      setBody('');
      uploads.clear();
      await queryClient.invalidateQueries({ queryKey: ['tickets', ticketId] });
      onSent?.();
    },
  });
  const insert = (html: string) => {
    setBody((current) => (isEmptyHtml(current) ? html : `${current}${html}`));
  };
  const empty = isEmptyHtml(body) && uploads.files.length === 0;
  const submit = () => {
    if (!empty && !send.isPending) send.mutate();
  };

  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {desk && (
        <div className="flex gap-1" role="tablist" aria-label={t('common:conversation.kind')}>
          {[false, true].map((value) => (
            <Button
              key={String(value)}
              type="button"
              role="tab"
              aria-selected={internal === value}
              size="sm"
              variant={internal === value ? 'secondary' : 'ghost'}
              onClick={() => {
                setInternal(value);
              }}
            >
              {value ? t('common:conversation.internalNote') : t('common:conversation.publicReply')}
            </Button>
          ))}
        </div>
      )}
      <RichTextEditor
        value={body}
        onChange={setBody}
        ariaLabel={t('common:conversation.message')}
        placeholder={
          internal ? t('common:conversation.notePlaceholder') : t('common:conversation.placeholder')
        }
        onSubmit={submit}
        className={cn(internal && 'border-amber-400')}
        {...(desk ? { searchPeople } : {})}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <UploadButton uploads={uploads} />
          {desk && <CannedPicker ticketId={ticketId} onPick={insert} />}
        </div>
        <Button type="submit" disabled={empty || send.isPending || uploads.busy}>
          {send.isPending ? t('common:conversation.sending') : t('common:conversation.send')}
        </Button>
      </div>
      {send.isError && <FormError error={send.error} />}
    </form>
  );
}

/** Desk only: insert a canned response, placeholders filled for this ticket. */
function CannedPicker({ ticketId, onPick }: { ticketId: string; onPick: (html: string) => void }) {
  const canned = useQuery(cannedQuery);
  const pick = useMutation({
    mutationFn: (id: string) => renderCanned(id, ticketId),
    onSuccess: onPick,
  });
  if (!canned.data?.length) return null;
  return (
    <>
      <select
        aria-label={t('common:canned.insert')}
        className="h-8 max-w-56 rounded-md border bg-background px-2 text-sm"
        value=""
        disabled={pick.isPending}
        onChange={(event) => {
          if (event.target.value) pick.mutate(event.target.value);
        }}
      >
        <option value="">{t('common:canned.insert')}</option>
        {canned.data.map((c) => (
          <option key={c.id} value={c.id}>
            {c.title}
          </option>
        ))}
      </select>
      {pick.isError && <FormError error={pick.error} />}
    </>
  );
}
