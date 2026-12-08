# Ingestion lifecycle

## State model

`RECEIVED → VALIDATED → SOURCE_PERSISTED → QUEUED → PROCESSING → EXTRACTED / INDEXED / RELATIONSHIPS_CREATED → COMPLETED`

Stages may complete independently. A failed extraction or embedding operation must not invalidate a safely persisted original source.

## Required properties

- Idempotency key per source event/import operation.
- Transactional outbox.
- Retry with bounded exponential backoff.
- Explicit terminal failure/dead-letter state.
- Operator-visible retry and replay.
- Stage-level status and timestamps.
- Duplicate detection by provider IDs and content hashes.
- Worker shutdown drains or safely releases work.
- Reprocessing uses versioned extractors and does not mutate raw source.

## Failure cases to test

1. Redis unavailable after source persistence.
2. Worker killed mid-extraction.
3. Duplicate provider event.
4. Object written but database transaction fails.
5. Database transaction committed but dispatcher crashes.
6. Embedding provider unavailable.
7. Partial attachment upload.
8. Container recreated with named volumes retained.
