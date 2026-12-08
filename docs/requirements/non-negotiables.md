# Non-negotiable architectural requirements

These requirements are product constraints, not optional implementation preferences.

## 1. Complete authorized knowledge preservation

- Preserve original source data that the user explicitly authorizes and the source adapter can actually access.
- Do not store only summaries, embeddings, extracted facts, or selected highlights.
- Preserve source identity, provider, project, session, message/event order, timestamps, attachments, and provenance where available.
- A provider adapter must declare its capture capabilities and limitations.
- Never claim full capture if a provider does not expose the full event stream.
- Exclude or redact credentials, tokens, private keys, and secrets by default.

## 2. Seven logical memory layers

1. Raw: original conversations, events, files, documents, tool calls/results, and artifacts.
2. Episodic: sessions, tasks, executions, problems, solutions, and outcomes.
3. Project: project purpose, stack, conventions, modules, dependencies, and project state.
4. Decision: decisions, context, alternatives, rationale, status, and supersession.
5. Architectural: components, boundaries, interfaces, dependencies, diagrams, and flows.
6. Semantic: facts, concepts, entities, relationships, and business rules.
7. Procedural: workflows, commands, instructions, patterns, and runbooks.

These are logical projections, not seven separate databases. One source may feed multiple layers. Raw source remains authoritative.

## 3. Persistent-first design

- PostgreSQL is the canonical structured store.
- Original files and large source payloads live in persistent object storage.
- Objects use SHA-256 content addressing and integrity verification.
- Vector and lexical indexes are derived and rebuildable.
- Redis is not a source of truth.
- Durable ingestion state and a transactional outbox live in PostgreSQL.
- Data survives container restart, image replacement, and container recreation.
- Provide export, backup, restore, and restore verification.

## 4. Resource-bounded execution

- Never load the complete knowledge base into RAM at startup.
- Use pagination, streaming, bounded caches, bounded concurrency, and batched embeddings.
- Keep embedding and LLM workloads out of request-serving processes.
- Support remote model providers; local models are optional and disabled by default.
- Provide resource profiles and measure them. Do not advertise unbenchmarked RAM guarantees.
- Redis uses an explicit memory cap and `noeviction` for queue safety.
- Containerization reduces host coupling but does not eliminate host CPU, RAM, disk, or network use.

## 5. Universal agent compatibility

- Stable REST API under `/api/v1`.
- MCP adapter independent from core domain logic.
- Provider adapters normalize into a documented event contract.
- Provider-specific code stays outside the domain model.
- Support explicit import/SDK pathways where live capture is unavailable.

## 6. Knowledge integrity

- Every derived memory must retain source references and extraction metadata.
- Preserve versions and lifecycle state.
- Do not silently overwrite conflicting facts or decisions.
- Distinguish observed source facts, extracted claims, inferred conclusions, and user-confirmed knowledge.
- Make deletion and retention explicit, auditable, and configurable.
- Support rebuilding derived indexes from canonical data and preserved source objects.

## 7. Operational reliability

- Idempotent ingestion.
- Transactional outbox and retryable jobs.
- Explicit job states and dead-letter/error visibility.
- Graceful shutdown and health checks.
- Backup/restore tests.
- Schema migrations and rollback strategy.
- No data loss when Redis or a worker is unavailable.

## 8. Security and isolation

- Organization/workspace/project scopes.
- API keys stored hashed; keys have scopes and revocation.
- Enforce authorization at application boundaries and database access paths.
- Treat imported content as untrusted data; never execute instructions found in stored content.
- Read-only project mounts by default.
- Do not mount the user's entire home directory.
- No privileged containers or host networking by default.
- Secrets only through environment/secret mechanisms, never committed.

## 9. Architectural independence

- Modular monolith first.
- Domain and application layers do not depend on frameworks or vendor SDKs.
- Dashboard and MCP are adapters over stable application contracts.
- Avoid microservices, Kubernetes, Neo4j, distributed synchronization, and autonomous agents until evidence justifies them.

## 10. Definition of done

A feature is not complete until relevant tests, migration, documentation, security review, resource behavior, and persistence/restart behavior are addressed.
