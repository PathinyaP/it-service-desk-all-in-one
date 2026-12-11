import { z } from 'zod';
import {
  COMMENT_VISIBILITY,
  IMPACT,
  PRIORITY,
  SOURCES,
  STATUS_CATEGORIES,
  TICKET_LINK_KINDS,
  TICKET_TYPES,
  URGENCY,
} from './constants.ts';
import { fileViewSchema } from './files.ts';
import { slaClockViewSchema } from './sla.ts';

/** Tickets API (`/api/v1/tickets`): module `tickets` (FR-TKT-1…7). */

const id = z.string().min(1).max(64);
const optionalId = z
  .string()
  .max(64)
  .transform((value) => (value === '' ? null : value))
  .nullable();
const title = z.string().trim().min(1).max(250);
/** Rich text from the editor; the server sanitises it before storing. */
const html = z.string().max(200_000);

/** Types that V1 can create and convert between (PROBLEM and CHANGE are V3). */
export const V1_TICKET_TYPES = ['INCIDENT', 'SERVICE_REQUEST'] as const;
export type V1TicketType = (typeof V1_TICKET_TYPES)[number];

/** History event kinds (`TicketEvent.kind`). */
export const TICKET_EVENT_KINDS = [
  'CREATED',
  'FIELD_CHANGED',
  'ASSIGNED',
  'STATUS_CHANGED',
  'TYPE_CHANGED',
  'PRIORITY_OVERRIDDEN',
  'MERGED_INTO',
  'MERGED_FROM',
  'LINKED',
  'UNLINKED',
  'PARENT_CHANGED',
  'SLA_WARNING',
  'SLA_BREACHED',
  'APPROVAL_REQUESTED',
  'APPROVAL_DECIDED',
  'IDENTITY_VERIFIED',
] as const;
export type TicketEventKind = (typeof TICKET_EVENT_KINDS)[number];

const personSchema = z.object({ id: z.string(), displayName: z.string() });

export const ticketStatusRefSchema = z.object({
  id: z.string(),
  key: z.string(),
  label: z.string(),
  category: z.enum(STATUS_CATEGORIES),
});

export const ticketSummarySchema = z.object({
  id: z.string(),
  number: z.string(),
  type: z.enum(TICKET_TYPES),
  title: z.string(),
  status: ticketStatusRefSchema,
  priority: z.enum(PRIORITY),
  requester: personSchema,
  assignee: personSchema.nullable(),
  teamId: z.string().nullable(),
  teamName: z.string().nullable(),
  categoryId: z.string().nullable(),
  isMajorIncident: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** SLA clocks (empty when no policy matched). */
  sla: z.array(slaClockViewSchema),
});
export type TicketSummary = z.infer<typeof ticketSummarySchema>;

export const ticketLinkSchema = z.object({
  id: z.string(),
  kind: z.enum(TICKET_LINK_KINDS),
  /** `out`: this ticket → other (e.g. "caused by" other); `in`: other → this ticket. */
  direction: z.enum(['out', 'in']),
  ticket: z.object({ id: z.string(), number: z.string(), title: z.string() }),
});
export type TicketLink = z.infer<typeof ticketLinkSchema>;

const ticketRefSchema = z.object({ id: z.string(), number: z.string(), title: z.string() });

export const ticketDetailSchema = ticketSummarySchema.extend({
  descriptionHtml: z.string(),
  impact: z.enum(IMPACT),
  urgency: z.enum(URGENCY),
  priorityOverrideReason: z.string().nullable(),
  source: z.enum(SOURCES),
  onBehalfOf: personSchema.nullable(),
  serviceId: z.string().nullable(),
  locationId: z.string().nullable(),
  firstRespondedAt: z.iso.datetime().nullable(),
  resolvedAt: z.iso.datetime().nullable(),
  closedAt: z.iso.datetime().nullable(),
  resolutionCode: z.string().nullable(),
  resolutionNote: z.string().nullable(),
  parent: ticketRefSchema.nullable(),
  children: z.array(ticketRefSchema),
  mergedInto: ticketRefSchema.nullable(),
  links: z.array(ticketLinkSchema),
  /** Files attached when the ticket was raised. */
  attachments: z.array(fileViewSchema),
  watcherIds: z.array(z.string()),
  /** Identity check (FR-TKT-12); null when not needed or the caller may not work on the ticket. */
  identityCheck: z
    .object({
      methods: z.array(z.string()),
      verified: z
        .object({ method: z.string(), at: z.iso.datetime(), by: personSchema.nullable() })
        .nullable(),
    })
    .nullable(),
  /** The requester's rating (CSAT), once given. */
  survey: z
    .object({
      rating: z.number().int().min(1).max(5),
      comment: z.string().nullable(),
      respondedAt: z.iso.datetime(),
    })
    .nullable(),
});
export type TicketDetail = z.infer<typeof ticketDetailSchema>;

export const ticketEventSchema = z.object({
  id: z.string(),
  kind: z.enum(TICKET_EVENT_KINDS),
  actor: personSchema.nullable(),
  field: z.string().nullable(),
  oldValue: z.string().nullable(),
  newValue: z.string().nullable(),
  createdAt: z.iso.datetime(),
});
export type TicketEvent = z.infer<typeof ticketEventSchema>;

// --- list ---

const csv = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .string()
    .max(500)
    .transform((value) => value.split(',').filter((v) => v !== ''))
    .pipe(z.array(z.enum(values)));

export const ticketListQuerySchema = z.object({
  /** Title or number contains. */
  search: z.string().trim().max(200).optional(),
  /** Comma-separated status categories, e.g. `NEW,OPEN`. */
  statusCategory: csv(STATUS_CATEGORIES).optional(),
  type: z.enum(TICKET_TYPES).optional(),
  priority: csv(PRIORITY).optional(),
  teamId: id.optional(),
  /** A user id, or `none` for unassigned tickets. */
  assigneeId: id.optional(),
  requesterId: id.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type TicketListQuery = z.input<typeof ticketListQuerySchema>;

export const ticketPageSchema = z.object({
  items: z.array(ticketSummarySchema),
  total: z.number().int(),
  page: z.number().int(),
  pageSize: z.number().int(),
});
export type TicketPage = z.infer<typeof ticketPageSchema>;

// --- create / update ---

export const ticketCreateSchema = z.object({
  type: z.enum(V1_TICKET_TYPES).default('INCIDENT'),
  title,
  descriptionHtml: html.default(''),
  impact: z.enum(IMPACT).default('LOW'),
  urgency: z.enum(URGENCY).default('LOW'),
  categoryId: optionalId.default(null),
  serviceId: optionalId.default(null),
  locationId: optionalId.default(null),
  /** Agents only: the requester (default: you). */
  requesterId: optionalId.default(null),
  /** Someone the ticket is raised for (e.g. a manager for a new joiner). */
  onBehalfOfId: optionalId.default(null),
  /** Agents only. */
  teamId: optionalId.default(null),
  /** Agents only. */
  assigneeId: optionalId.default(null),
  /** Agents only; default `AGENT` for agents and `PORTAL` for requesters. */
  source: z.enum(SOURCES).optional(),
  /** Pending uploads (`POST /files`) to attach. */
  attachmentIds: z.array(id).max(20).default([]),
});
export type TicketCreateInput = z.input<typeof ticketCreateSchema>;

/** Field changes; leave a field out to keep it. Priority follows impact × urgency. */
export const ticketUpdateSchema = z
  .object({
    title: title.optional(),
    descriptionHtml: html.optional(),
    impact: z.enum(IMPACT).optional(),
    urgency: z.enum(URGENCY).optional(),
    categoryId: optionalId.optional(),
    serviceId: optionalId.optional(),
    locationId: optionalId.optional(),
    onBehalfOfId: optionalId.optional(),
    isMajorIncident: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, {
    error: 'Nothing to change',
  });
export type TicketUpdateInput = z.input<typeof ticketUpdateSchema>;

/** Set a priority by hand (with a reason), or `null` to go back to the matrix. */
export const ticketPrioritySchema = z.union([
  z.object({ priority: z.enum(PRIORITY), reason: z.string().trim().min(1).max(450) }),
  z.object({ priority: z.null() }),
]);
export type TicketPriorityInput = z.input<typeof ticketPrioritySchema>;

export const ticketAssignSchema = z.object({
  teamId: optionalId,
  assigneeId: optionalId,
});
export type TicketAssignInput = z.input<typeof ticketAssignSchema>;

export const ticketStatusChangeSchema = z.object({
  statusId: id,
  /** Needed when resolving (setting `tickets.resolution.required`). */
  resolutionCode: z.string().trim().min(1).max(50).optional(),
  resolutionNote: z.string().trim().min(1).max(10_000).optional(),
});
export type TicketStatusChangeInput = z.input<typeof ticketStatusChangeSchema>;

/** The agent confirms who is asking; `method` is one of `security.identityCheck.methods`. */
export const ticketIdentitySchema = z.object({ method: z.string().trim().min(1).max(100) });

export const ticketConvertSchema = z.object({ type: z.enum(V1_TICKET_TYPES) });

export const ticketMergeSchema = z.object({
  /** The ticket that stays; this one is closed as its duplicate. */
  targetId: id,
});

export const ticketLinkCreateSchema = z.object({
  toTicketId: id,
  kind: z.enum(TICKET_LINK_KINDS),
});

export const ticketParentSchema = z.object({ parentId: optionalId });

export const ticketLinkParamsSchema = z.object({ id, linkId: id });

// --- bulk actions (agent workspace) ---

export const ticketBulkSchema = z.object({
  ids: z.array(id).min(1).max(100),
  action: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('assign'),
      /** Leave out to keep each ticket's team. */
      teamId: optionalId.optional(),
      assigneeId: optionalId,
    }),
    z.object({ kind: z.literal('status'), ...ticketStatusChangeSchema.shape }),
    z.object({
      kind: z.literal('priority'),
      priority: z.enum(PRIORITY),
      reason: z.string().trim().min(1).max(450),
    }),
  ]),
});
export type TicketBulkInput = z.input<typeof ticketBulkSchema>;

/** One result per id: each ticket is changed on its own, so one refusal does not stop the rest. */
export const ticketBulkResultSchema = z.object({
  results: z.array(z.object({ id: z.string(), ok: z.boolean(), code: z.string().nullable() })),
});
export type TicketBulkResult = z.infer<typeof ticketBulkResultSchema>;

// --- comments (FR-TKT-4) ---

export const commentSchema = z.object({
  id: z.string(),
  visibility: z.enum(COMMENT_VISIBILITY),
  bodyHtml: z.string(),
  /** Null for system comments. */
  author: personSchema.nullable(),
  /** The requester (or "on behalf of" user) wrote it, not the desk. */
  fromRequester: z.boolean(),
  channel: z.string(),
  attachments: z.array(fileViewSchema),
  createdAt: z.iso.datetime(),
  editedAt: z.iso.datetime().nullable(),
});
export type TicketComment = z.infer<typeof commentSchema>;

export const commentCreateSchema = z.object({
  bodyHtml: html,
  visibility: z.enum(COMMENT_VISIBILITY).default('PUBLIC'),
  /** Pending uploads (`POST /files`) to attach; inline images must be listed too. */
  attachmentIds: z.array(id).max(20).default([]),
});
export type CommentCreateInput = z.input<typeof commentCreateSchema>;

/** Statuses for pickers (admin of the list comes with the statuses task). */
export const ticketStatusSchema = ticketStatusRefSchema.extend({
  sortOrder: z.number().int(),
  isDefault: z.boolean(),
  isActive: z.boolean(),
});
export type TicketStatus = z.infer<typeof ticketStatusSchema>;

// --- requester actions (portal, FR-PRT-4) ---

/** Reopen a resolved ticket: the reason becomes a public reply. */
export const ticketReopenSchema = z.object({
  bodyHtml: html.min(1),
  attachmentIds: z.array(id).max(20).default([]),
});
export type TicketReopenInput = z.input<typeof ticketReopenSchema>;

/** CSAT: 1 (very unhappy) to 5 (very happy), once per ticket. */
export const surveyInputSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z
    .string()
    .trim()
    .max(2000)
    .transform((value) => (value === '' ? null : value))
    .nullable()
    .default(null),
});
export type SurveyInput = z.input<typeof surveyInputSchema>;
