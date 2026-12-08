import { z } from 'zod';
import { localeParamsSchema } from './catalog.ts';
import { KB_AUDIENCE, KB_STATUS } from './constants.ts';
import { isoDateSchema } from './sla.ts';

/**
 * Knowledge base (FR-KB-1..4): articles in one base language with translations, audience
 * (PUBLIC portal / INTERNAL agents), status flow DRAFT → REVIEW → PUBLISHED → ARCHIVED,
 * version history and helpful yes/no feedback.
 */

const id = z.string().min(1).max(64);
const nullableId = id
  .or(z.literal(''))
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .default(null);

export const kbStatusSchema = z.enum(KB_STATUS);
export type KbStatus = z.infer<typeof kbStatusSchema>;
export const kbAudienceSchema = z.enum(KB_AUDIENCE);
export type KbAudience = z.infer<typeof kbAudienceSchema>;

// --- categories (flat list in V1) ---

export const kbCategorySchema = z.object({
  id: z.string(),
  name: z.string(),
  sortOrder: z.number().int(),
});
export type KbCategory = z.infer<typeof kbCategorySchema>;

export const kbCategoryInputSchema = z.object({
  name: z.string().trim().min(1).max(200),
  sortOrder: z.number().int().min(0).max(100_000).default(0),
});
export type KbCategoryInput = z.input<typeof kbCategoryInputSchema>;

// --- articles (writers and publishers) ---

export const kbTagsSchema = z
  .array(z.string().trim().min(1).max(50))
  .max(20)
  .default([])
  // Same tag typed twice (any case) is kept once, as first typed.
  .transform((tags) =>
    tags.filter((tag, i) => tags.findIndex((t) => t.toLowerCase() === tag.toLowerCase()) === i),
  );

export const kbArticleInputSchema = z.object({
  title: z.string().trim().min(1).max(250),
  bodyHtml: z.string().min(1).max(200_000),
  audience: kbAudienceSchema.default('PUBLIC'),
  categoryId: nullableId,
  tags: kbTagsSchema,
  /** Review-by date (FR-KB-4); shown in the list. */
  reviewDueAt: isoDateSchema.nullable().default(null),
  /** Language of the base text; an available language. Only used when creating. */
  locale: localeParamsSchema.shape.locale.optional(),
  changeNote: z.string().trim().max(450).optional(),
});
export type KbArticleInput = z.input<typeof kbArticleInputSchema>;

export const kbArticleSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  status: kbStatusSchema,
  audience: kbAudienceSchema,
  locale: z.string(),
  categoryId: z.string().nullable(),
  tags: z.array(z.string()),
  version: z.number().int(),
  viewCount: z.number().int(),
  helpfulCount: z.number().int(),
  notHelpfulCount: z.number().int(),
  reviewDueAt: isoDateSchema.nullable(),
  updatedAt: z.iso.datetime(),
});
export type KbArticleSummary = z.infer<typeof kbArticleSummarySchema>;

export const kbTranslationSchema = z.object({
  locale: z.string(),
  title: z.string(),
  bodyHtml: z.string(),
  status: kbStatusSchema,
  version: z.number().int(),
  updatedAt: z.iso.datetime(),
});
export type KbTranslation = z.infer<typeof kbTranslationSchema>;

export const kbArticleDetailSchema = kbArticleSummarySchema.extend({
  bodyHtml: z.string(),
  sourceTicketId: z.string().nullable(),
  publishedAt: z.iso.datetime().nullable(),
  translations: z.array(kbTranslationSchema),
});
export type KbArticleDetail = z.infer<typeof kbArticleDetailSchema>;

export const kbListQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  status: kbStatusSchema.optional(),
  audience: kbAudienceSchema.optional(),
  categoryId: id.optional(),
});

export const kbStatusChangeSchema = z.object({ status: kbStatusSchema });

export const kbTranslationInputSchema = z.object({
  title: z.string().trim().min(1).max(250),
  bodyHtml: z.string().min(1).max(200_000),
  status: kbStatusSchema.default('DRAFT'),
  changeNote: z.string().trim().max(450).optional(),
});
export type KbTranslationInput = z.input<typeof kbTranslationInputSchema>;

export const kbVersionSchema = z.object({
  locale: z.string(),
  version: z.number().int(),
  title: z.string(),
  bodyHtml: z.string(),
  changeNote: z.string().nullable(),
  authorName: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type KbVersion = z.infer<typeof kbVersionSchema>;

export const kbFromTicketSchema = z.object({ ticketId: id });

// --- reading (portal and agents) ---

export const kbReadQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
  categoryId: id.optional(),
  tag: z.string().trim().max(50).optional(),
  locale: localeParamsSchema.shape.locale.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const kbReadSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  /** Plain text start of the body. */
  excerpt: z.string(),
  /** Language shown: the reader's when translated, else the base language. */
  locale: z.string(),
  audience: kbAudienceSchema,
  categoryId: z.string().nullable(),
});
export type KbReadSummary = z.infer<typeof kbReadSummarySchema>;

export const kbReadArticleSchema = z.object({
  id: z.string(),
  title: z.string(),
  bodyHtml: z.string(),
  locale: z.string(),
  audience: kbAudienceSchema,
  categoryId: z.string().nullable(),
  tags: z.array(z.string()),
  updatedAt: z.iso.datetime(),
  helpfulCount: z.number().int(),
  notHelpfulCount: z.number().int(),
  /** The reader's own vote, if any. */
  myFeedback: z.boolean().nullable(),
});
export type KbReadArticle = z.infer<typeof kbReadArticleSchema>;

export const kbFeedbackInputSchema = z.object({ helpful: z.boolean() });
