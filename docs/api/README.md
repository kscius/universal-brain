# API contract principles

**M5 operations:** `GET /api/v1/organizations/:organizationId/operations` is admin-only. It returns the active resource profile, configured CPU and memory caps, `workerBatch`, process `rssBytes` and `heapUsedBytes`, and `{ retention, setCount }` for backup directories. `outbox.open` counts pending and claimed rows. `outbox.dead` counts rows with status `dead`. Both counts are for the whole instance, not the organization in the URL. `measured` is false. It does not return filesystem paths, database URLs, secrets, or outbox payloads.

**M5 addition:** `POST /api/v1/organizations/:organizationId/exports` requires an admin key for that organization. The body is `{ exportId, tables, objectCount }`. It does not return dump bytes, database URLs, or key hashes. `POST /api/v1/organizations/:organizationId/keys/:keyId/rotate` returns the new secret once in `{ id, name, scopes, apiKey }`. `GET /api/v1/organizations/:organizationId/audit` is admin-only and returns `{ items, nextCursor }` with ids, actor key ids, actions, target ids, and timestamps — not secrets.

**M1 status:** health routes stay unversioned. `GET /api/v1` is service identity. Canonical routes live under `/api/v1/organizations/...` for workspaces, projects, agents, sessions, ingestions, and source objects. Ingestion writes require an `Idempotency-Key` header. OpenAPI is not published yet. Do not send secrets in source bytes; matching payloads are rejected and not stored.

- Prefix: `/api/v1`.
- OpenAPI is the source of truth for REST contracts.
- Use stable resource IDs; do not expose storage paths.
- Enforce organization/workspace/project scopes on every endpoint.
- Paginate list endpoints; support cursor pagination for large event streams.
- Provide idempotency keys for ingestion writes.
- Return provenance and source references for retrieved memories.
- Keep provider-specific payloads in adapter/raw-source boundaries.
- Return the plaintext API key only from create and rotate; never from later reads.
