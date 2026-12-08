# Applications

- `api`: Fastify process. M0 serves health and service identity.
- `worker`: M0 connectivity process with graceful shutdown. No extraction yet.
- `mcp`: documented stub. No tools are registered.
- `dashboard`: documented stub. No UI is served.

Each app depends on application contracts/use cases, not on another app's internal implementation.
