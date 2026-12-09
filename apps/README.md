# Applications

- `api`: Fastify process. Health, service identity, and M1 canonical routes.
- `worker`: connectivity loop, outbox dispatch, then `rules/v1` extraction. Extraction failure does not change outbox status.
- `mcp`: JSON-RPC adapter for ingest, session list, and transcript.
- `dashboard`: status, search, and snapshot pages on the `deferred` profile. It reads the API. It does not hold `DATABASE_URL`. `DASHBOARD_API_KEY` stays on the server and is not rendered.

Each app depends on application contracts/use cases, not on another app's internal implementation.
