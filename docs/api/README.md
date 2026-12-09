# API contract principles

**M5 addition:** `POST /api/v1/organizations/:organizationId/exports` requires an admin key for that organization. The body is `{ exportId, tables, objectCount }`. It does not return dump bytes, database URLs, or key hashes.

**M1 status:** health routes stay unversioned. `GET /api/v1` is service identity. Canonical routes live under `/api/v1/organizations/...` for workspaces, projects, agents, sessions, ingestions, and source objects. Ingestion writes require an `Idempotency-Key` header. OpenAPI is not published yet. Do not send secrets in source bytes; matching payloads are rejected and not stored.

- Prefix: `/api/v1`.
- OpenAPI is the source of truth for REST contracts.
- Use stable resource IDs; do not expose storage paths.
- Enforce organization/workspace/project scopes on every endpoint.
- Paginate list endpoints; support cursor pagination for large event streams.
- Provide idempotency keys for ingestion writes.
- Return provenance and source references for retrieved memories.
- Keep provider-specific payloads in adapter/raw-source boundaries.
- Never return API keys after initial creation.
