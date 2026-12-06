import { z } from 'zod';

/** `POST /api/v1/files` answer: the stored file, private to the uploader until attached. */
export const fileViewSchema = z.object({
  id: z.string(),
  fileName: z.string(),
  contentType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
});
export type FileView = z.infer<typeof fileViewSchema>;
