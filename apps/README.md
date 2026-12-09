# Applications

- `api`: Fastify process. Health, service identity, and M1 canonical routes.
- `worker`: connectivity loop, outbox dispatch, then `rules/v1` extraction. Extraction failure does not change outbox status.
- `mcp`: JSON-RPC adapter for ingest, session list, and transcript.
- `dashboard`: status page on the `deferred` profile. It reads the public API and does not hold a database URL or an API key.

Each app depends on application contracts/use cases, not on another app's internal implementation.
