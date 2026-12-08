# Applications

- `api`: Fastify process. Health, service identity, and M1 canonical routes.
- `worker`: connectivity loop plus outbox dispatch. No extraction yet.
- `mcp`: JSON-RPC adapter for ingest, session list, and transcript.
- `dashboard`: documented stub. No UI is served.

Each app depends on application contracts/use cases, not on another app's internal implementation.
