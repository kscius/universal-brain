# Persistence and storage contract

## Canonical versus derived data

| Data | Store | Authority |
|---|---|---|
| Tenant/project/session metadata | PostgreSQL | Canonical |
| Memory/decision/entity/relation records | PostgreSQL | Canonical, with provenance |
| Original large content and attachments | Object volume | Canonical source bytes |
| SHA-256 object metadata | PostgreSQL | Canonical index of objects |
| Embeddings and search chunks | PostgreSQL/pgvector | Derived, rebuildable |
| Redis queue/cache | Redis volume | Operational only |
| Outbox and job lifecycle | PostgreSQL | Durable recovery authority |
| Backups | Separate persistent backup target | Recovery copy |

## Object layout

Suggested logical layout (not necessarily the final physical layout):

```text
objects/
  sha256/
    ab/
      abcdef...       # immutable object bytes
  manifests/
  exports/
backups/
```

Store the original filename, media type, source, tenant/project scope, size, checksum, and timestamps as metadata. Avoid embedding untrusted filenames directly into filesystem paths.

## Ingestion transaction

1. Validate identity, scope, size, and source capabilities.
2. Apply secret detection/redaction policy.
3. Write immutable source object to a temporary file.
4. Verify SHA-256 and atomically move to content-addressed path.
5. In one PostgreSQL transaction, persist source metadata and outbox event.
6. Dispatcher publishes the outbox event to Redis/BullMQ.
7. Worker performs extraction/indexing idempotently.
8. Persist extraction status and provenance.
9. Mark outbox/job complete only after durable stage completion.

If object write succeeds but DB transaction fails, orphan-object reconciliation may safely remove unreferenced objects after a grace period. If DB/outbox succeeds but Redis is down, dispatcher retries later.

## Backup and restore

A valid backup must include:
- PostgreSQL database snapshot/dump.
- Object store contents.
- Relevant configuration and encryption/key recovery instructions (never plaintext secrets in the backup manifest).
- Schema/application version metadata.

Restore must verify object checksums and database consistency. Backups are not complete until restore tests pass.
