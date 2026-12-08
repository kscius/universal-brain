# API contract principles

**M0 status:** the running API exposes `GET /health/live`, `GET /health/ready`, and `GET /api/v1` (service identity only). There is no auth, no ingestion, and no OpenAPI document yet. Health routes stay unversioned so orchestrators can probe them. Everything else under `/api/v1` is reserved.

- Prefix: `/api/v1`.
- OpenAPI is the source of truth for REST contracts.
- Use stable resource IDs; do not expose storage paths.
- Enforce organization/workspace/project scopes on every endpoint.
- Paginate list endpoints; support cursor pagination for large event streams.
- Provide idempotency keys for ingestion writes.
- Return provenance and source references for retrieved memories.
- Keep provider-specific payloads in adapter/raw-source boundaries.
- Never return API keys after initial creation.
