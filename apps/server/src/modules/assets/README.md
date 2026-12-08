# Module: assets

Assets, basic (FR-AST-1..5).

- `repo.ts` — asset types (custom field definitions as JSON text), assets, `AssetEvent` history,
  `TicketAsset` links, and the user/location lookups the checks and import need.
- `rules.ts` — pure: custom field checks, history events for a create or update.
- `import.ts` — pure: CSV import plan (column mapping, per-row issues, create/update/unchanged).
- `service.ts` — `AssetService`: types, assets, ticket links, import and export.
- `routes.ts` — `/api/v1/asset-types`, `/api/v1/assets` (+ `/export`, `/import`),
  `/api/v1/tickets/:id/assets`.

## Rules worth knowing
- `asset.read.own` sees only assets assigned to the caller (404 otherwise); `asset.read.all` sees
  all, plus linked tickets on the asset page. `asset.write` changes assets, links them to tickets,
  imports, and manages types (no separate admin permission in V1).
- Custom field values are text per key, checked against the type (`text`, `number`, `date`,
  `choice`, required). Empty values are not stored.
- Every change adds history events: CREATED, ASSIGNED / RETURNED (a change of `assignedToId`),
  STATUS_CHANGED, FIELD_CHANGED (`cf.<key>` for custom fields). Ids are stored as names.
- Cost is a Decimal column, exposed as text with 2 decimals.
- Deletes are soft and audited; the tag (and a deleted type's key) gets a `~deleted~<id>` suffix
  so it can be used again. Retire real assets with the RETIRED status instead.
- Import: rows match live assets by tag; only mapped columns change. Nothing is saved when any row
  has an issue. The export uses the import column names, so an export imports back unchanged.
  Exported cells starting with `= + - @` get a leading `'` (CSV injection); the import removes it.
- Type, delete and import actions are audited; asset edits are kept in the asset history.
- Not built: asset question in the catalogue form builder; budget links (`vendorId`, M9c).
