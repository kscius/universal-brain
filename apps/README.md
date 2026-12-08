# Applications

- `api`: Fastify process. Health, service identity, and M1 canonical routes.
- `worker`: connectivity loop plus outbox dispatch. No extraction yet.
- `mcp`: documented stub. No tools are registered.
- `dashboard`: documented stub. No UI is served.

Each app depends on application contracts/use cases, not on another app's internal implementation.
