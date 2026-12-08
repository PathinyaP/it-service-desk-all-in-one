# Module: catalog

Ticket categories and the service catalogue (FR-TKT-2, FR-PRT-3, docs/05 "Admin form builder").

- `repo.ts` — categories (3-level tree), services, catalogue items (form as JSON text in
  `CatalogItem.formSchema`), item translations (`CatalogItemTranslation`) and service
  translations (generic `Translation`, entity `Service`).
- `service.ts` — `CategoryService`: category tree rules.
- `catalog.ts` — `CatalogService`: services and items (admin, audited), translations, the portal
  view in the reader's language, and requests that become tickets.
- `routes.ts` — `/api/v1/categories`; `catalog-routes.ts` — `/api/v1/services`,
  `/api/v1/catalog-items`, and the portal's `/api/v1/catalog…`.

## Rules worth knowing
- The form schema and its answer check live in `packages/shared/src/catalog.ts`, so the browser and
  the server validate the same way. A condition (`showIf`) may only use an earlier question, so
  visibility is decided top to bottom without cycles; hidden questions are dropped from answers.
- A request raises a ticket of the item's type with the item's category and service, routed to the
  item's team (requesters cannot pick a team otherwise). Answers are stored as JSON in
  `Ticket.formAnswers` and written into the description (labels as the admin wrote them).
- User answers must be active users; file answers are the requester's pending uploads and become
  ticket attachments. `/api/v1/catalog/people` gives requesters names only, for the user picker.
- A `systems` question (onboarding/offboarding) answers with role ids of active systems in the
  system register, offered by `/api/v1/catalog/systems` (names only); the description lists them
  as "System: Role".
- A `leaver` question (one per form) picks the person leaving; inactive users are accepted. It
  makes the ticket an offboarding ticket for the leaver check (module access).
- The portal hides inactive items and items of inactive services (404 on the detail and request).
- Asset picker questions wait for assets (M9). An item may name an approval chain: the request then
  starts it (module `approvals`) right after the ticket is created.
