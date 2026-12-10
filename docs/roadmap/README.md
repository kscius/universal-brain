# Roadmap

## M0 — Foundation and architecture enforcement
- Repository, pnpm workspace, lint/typecheck/test tooling.
- Compose PostgreSQL + pgvector and Redis with persistent volumes.
- Health checks, env validation, migrations framework.
- Domain boundaries and API contracts.
- CI, security baseline, documentation.
- Prove restart/recreation persistence.

## M1 — Canonical persistence and raw ingestion
- Organization/workspace/project/agent/session/event model.
- Object store interface and filesystem implementation.
- SHA-256 content addressing, integrity checks, metadata.
- Transactional outbox and idempotent ingestion.
- REST endpoints for projects, sessions, source objects, ingestion status.
- Integration tests for crash/retry/restart.

## M2 — Agent connectivity
- MCP server and REST API key authentication.
- Generic SDK/import path.
- Provider capability matrix.
- First provider adapters selected by evidence and accessible interfaces.
- Session/event normalization and provenance.

## M3 — Seven-layer knowledge engine
- Extraction and classification.
- Decision/entity/relation models.
- Episodic/project/architecture/procedural projections.
- Versioning, confidence, conflicts, user confirmation.
- Hybrid search and citations to original source.

## M4 — Project indexer and dashboard
- Explicit project registration and read-only scanning.
- Incremental manifests, hashes, snapshots, diffs, Git linkage.
- Raw archive and project structure explorer.
- Memory explorer, graph, timeline, search playground, processing center.

Shipped from M4: registration, read-only scanning, manifests, hashes, snapshots, diffs, and Git linkage. Dashboard search is lexical. The explorer, memory explorer, graph, timeline, playground, and processing center are not the next build. Follow "Next, in this order" below.

## M5 — Reliability and production hardening
- Backup/restore, retention, deletion, export.
- RBAC, audit, key rotation/revocation.
- Resource profiles and benchmarks.
- Observability, performance, security and E2E tests.
- Public release documentation.

## M6 — Read-only dashboard
- The deferred Compose profile serves status, search, and snapshot pages.
- Search calls the existing knowledge route. Snapshots call the existing list and diff reads.
- The API key stays in `DASHBOARD_API_KEY` and is not rendered.
- Graph and timeline are not part of this dashboard.

## Next, in this order

1. BullMQ only when a consumer needs delayed retries. The Redis list `ub:m1:outbox` has no reader yet.
2. Embeddings and hybrid rank only after a provider is chosen. `measured` stays false.
3. Live provider capture only with a verified interface. Backup encryption is the optional `BACKUP_ENCRYPTION_KEY`. MCP transcript reads and raw object reads are audited.

Do not implement all integrations or advanced autonomous features before M1 persistence and recovery are proven.
