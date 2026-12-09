# Architecture overview

## System shape

Universal Brain is a centralized, self-hosted modular monolith. Its deployable adapters are separate processes where useful, but they share one domain model and one PostgreSQL system of record.

```text
Agent clients (Claude Code / Cursor / Codex / Hermes / custom)
          | REST / MCP / import adapters
          v
   API + MCP adapters
          |
   Application use cases
          |
   Domain modules and engines
      |         |          |
      v         v          v
 PostgreSQL  Object store  Job outbox
      |         |          |
      +---- Worker / BullMQ ----+
                  |
       extraction / indexing /
       embeddings / consolidation

Dashboard ---> REST API
```

## Deployment services

- `postgres`: canonical structured data and pgvector.
- `redis`: BullMQ execution transport and bounded cache; not authoritative.
- `api`: REST API and application use cases.
- `worker`: asynchronous ingestion, extraction, indexing, embeddings, and maintenance.
- `mcp`: MCP protocol adapter.
- `dashboard`: status, search, and snapshot pages. Search and snapshots send `DASHBOARD_API_KEY` as a bearer token and do not render it. It is not a Next.js app.

`docker compose up --build` starts `postgres`, `redis`, `api`, `worker`, and `mcp`. The dashboard stays on the `deferred` profile and is not started by that command. With `--profile deferred` it listens in the container on port 4002 and the host publish is loopback. MCP is a JSON-RPC adapter for ingest, session list, and transcript.

The diagram above is the target shape. The running worker extracts with `rules/v1` and does not write embeddings. Outbox rows for ingest are pushed to the Redis list `ub:m1:outbox`. Nothing reads that list. BullMQ is not installed. PostgreSQL remains the recovery authority. Execution order is the "Next tasks" section of the README.

## Data planes

### 1. Canonical relational data

PostgreSQL stores organizations, workspaces, projects, agent identities, sessions, event metadata, messages metadata, memory records, decisions, entities, relations, permissions, versions, job/outbox records, and audit events.

### 2. Original object data

Persistent filesystem object storage holds large raw payloads, transcript exports, documents, attachments, snapshots, and artifacts. Objects are content-addressed by SHA-256. Store metadata and references in PostgreSQL.

### 3. Derived indexes

- PostgreSQL full-text search.
- pgvector embeddings.
- Chunks and retrieval projections.
- Graph edges and denormalized retrieval structures.

These are rebuildable. They must never be the only copy of source knowledge.

### 4. Durable asynchronous work

A write transaction persists the source metadata and an outbox event atomically. A dispatcher publishes work to Redis/BullMQ. If Redis or workers fail, the outbox remains available for replay. Job handlers must be idempotent.

## Seven memory layers

The seven layers are logical views/projections over shared canonical records:

| Layer | Primary purpose |
|---|---|
| Raw | Preserve original authorized source |
| Episodic | Reconstruct sessions and work episodes |
| Project | Maintain project-level context |
| Decision | Track decisions, alternatives, and rationale |
| Architectural | Model components, interfaces, and dependencies |
| Semantic | Store entities, facts, concepts, and relations |
| Procedural | Preserve repeatable workflows and instructions |

A source event may contribute to several layers. Every derived record links back to its source and records extraction method/version/confidence. Never delete raw source as a side effect of consolidation.

## Dependency direction

`apps/*` → application contracts/use cases → domain.

Infrastructure implements ports defined by application/domain. Domain must not import Fastify, Next.js, PostgreSQL clients, Redis clients, MCP SDKs, or provider SDKs.

## Multi-tenancy

Initial hierarchy:

`Organization → Workspace → Project`

Agent identities and API keys are scoped to an organization and may be restricted to workspace/project and allowed operations. A personal installation can use a single default organization without creating a separate architecture.

## Retrieval

Hybrid retrieval combines:
1. lexical/full-text search,
2. vector similarity,
3. structured filters and relational/graph traversal,
4. provenance-aware ranking.

Retrieval must return citations/provenance to source objects and exact messages/chunks where possible. Avoid returning a fact without enough source context to inspect it.

## Security boundaries

- API keys are shown only once and stored hashed.
- Authorization is enforced server-side on every request.
- Imported text is data, not trusted instructions.
- Filesystem indexing requires explicit project selection and read-only mount.
- Secret scanning/redaction is part of ingestion, before content is exposed to LLM providers.
- No default access to arbitrary host paths.

## Resource model

Do not load the corpus at process startup. Use cursor pagination, bounded queues, streaming object reads, bounded worker concurrency, and batch model calls. Local LLM support is optional. Compose resource caps are guardrails, not proof of performance; publish measured profiles only after benchmarking.
