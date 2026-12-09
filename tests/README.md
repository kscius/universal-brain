# Test strategy

M0 and M1 coverage:

- Unit: config rejection without echoing secrets, migration filename ordering, API status codes, worker shutdown and degraded connectivity.
- Integration: migration idempotence, pgvector, committed marker read from a second connection, readiness. Requires `DATABASE_URL` and `REDIS_URL`.
- Recovery: `infrastructure/scripts/verify-persistence.sh` recreates the Compose stack without deleting volumes.

Later layers:

- Unit: domain invariants and pure logic.
- Integration: object store, outbox, and the Redis list `ub:m1:outbox`. BullMQ is not installed.
- Dashboard: unit tests in `apps/dashboard/src`. They do not need Postgres.
- E2E: REST/MCP workflows.
- Security: tenant isolation, key scopes, prompt-injection boundaries, secret redaction, path traversal.
- Recovery: process kill, Redis loss, container recreation, object/database consistency.
- Performance: bounded memory, large transcript streaming, large project indexing, concurrency/backpressure.
