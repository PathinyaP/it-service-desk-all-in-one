# core/openapi — API spec and `/api/docs`

OpenAPI 3.1 document built from the routes themselves, plus Swagger UI.

| Where | What |
|---|---|
| `/api/docs/` | Swagger UI (anyone in development/test; permission `apitoken.manage` in production) |
| `/api/docs/json`, `/api/docs/yaml` | The spec (same access) |
| `docs/api/openapi.json` | The spec in the repo, for readers and agents without a running server |

## Documenting a route
Every `/api/v1/` route declares `config.docs` next to `config.access`; without it the server
refuses to start (`MissingRouteDocsError`).

```ts
app.get(
  '/api/v1/audit-log',
  {
    config: {
      access: 'auditlog.read',
      docs: {
        summary: 'Search the audit log',
        tags: ['audit'],               // API_TAGS in docs.ts; add a tag there for a new module
        query: auditLogQuerySchema,     // Zod schemas from packages/shared
        responses: { 200: { description: 'One page', schema: auditLogPageSchema } },
      },
    },
  },
  handler,
);
```

- `params`, `query`, `body` (JSON) or `upload: { field }` (multipart); `responses` by status:
  `schema` for JSON, nothing for an empty answer, `binary: true` for a file.
- Added automatically: the access line in the description, `security` (session cookie; CSRF header
  on POST/PUT/PATCH/DELETE unless `csrf: false`), `x-access`, and a `default` problem+json error.
- The schemas only describe the API. Handlers still validate with `parseInput()`; Fastify's route
  `schema` is not used.

## Keeping `docs/api/openapi.json` current
`test/openapi.test.ts` compares the live spec with the file. After an API change:

```sh
pnpm --filter @itdesk/server exec vitest run test/openapi.test.ts -u
```

CI fails when the committed file is stale.

## Files
- `docs.ts` — `RouteDocs` type, tags, security schemes, Zod → JSON Schema (`z.toJSONSchema`), the
  operation builder.
- `plugin.ts` — registers `@fastify/swagger` (collects routes; register before any route) and
  `@fastify/swagger-ui` (register after the access guard, which gives its routes their access).
