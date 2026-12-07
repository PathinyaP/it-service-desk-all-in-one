import {
  commentSchema,
  fileViewSchema,
  userPageSchema,
  type CommentCreateInput,
  type FileView,
} from '@itdesk/shared';
import { queryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import { apiGet, apiSend, apiUpload } from './api.ts';

// Ticket conversation: comments, uploads, people to @mention.

export const commentsQuery = (ticketId: string) =>
  queryOptions({
    queryKey: ['tickets', ticketId, 'comments'],
    queryFn: ({ signal }) =>
      apiGet(`/api/v1/tickets/${ticketId}/comments`, z.array(commentSchema), signal),
  });

export function postComment(ticketId: string, input: CommentCreateInput): Promise<{ id: string }> {
  return apiSend(
    'POST',
    `/api/v1/tickets/${ticketId}/comments`,
    input,
    z.object({ id: z.string() }),
  );
}

export function uploadFile(file: File): Promise<FileView> {
  return apiUpload('/api/v1/files', file, fileViewSchema);
}

export const fileUrl = (id: string): string => `/api/v1/files/${id}`;

/** Active people whose name matches, for the @mention list (needs `user.read`). */
export async function searchPeople(search: string): Promise<{ id: string; label: string }[]> {
  const params = new URLSearchParams({ search, active: 'true', pageSize: '8' });
  const page = await apiGet(`/api/v1/users?${params.toString()}`, userPageSchema);
  return page.items.map((u) => ({ id: u.id, label: u.displayName }));
}

/** True when the editor HTML has no text and no image (Tiptap leaves `<p></p>`). */
export function isEmptyHtml(html: string): boolean {
  return !/<img\b/i.test(html) && html.replace(/<[^>]*>/g, '').replace(/&nbsp;|\s/g, '') === '';
}

/** Human file size: 512 B, 1.2 KB, 3.4 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
