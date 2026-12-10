# Universal Brain

**A self-hosted, persistent, provider-agnostic knowledge and memory system for AI agents.**

Universal Brain stores authorized source material and will derive consultable knowledge from it. M0 is the runnable foundation. M1 adds the canonical tenant model, SHA-256 object storage, idempotent raw ingestion, and a PostgreSQL outbox. M2 adds hashed API keys, a generic client, JSONL import, and an MCP adapter over those same use cases. M3 projects ingested text into cited knowledge records with a deterministic `rules/v1` extractor. M4 registers an allowlisted project root and stores an incremental file manifest, with hashes, a diff, and the current Git commit when the root is a repository. M5 writes a coordinated backup of PostgreSQL and the referenced object bytes, restores it after checking those hashes, exports one organization, and deletes old backup directories. It also rotates hashed API keys in one transaction and appends organization-scoped audit rows for admin actions and HTTP transcript reads. M6 adds a status page on the Compose profile `deferred`. It reads the public health and service routes. `GET /search` and `GET /snapshots` call the existing knowledge search and indexer reads when `DASHBOARD_API_KEY` is set. The key stays on the server. None of these slices call an LLM or write embeddings.

## Product principles

1. Preserve authorized source material; never make summaries the only copy.
2. Treat derived memories and indexes as rebuildable projections.
3. Trace every derived fact to its source and version.
4. Use bounded, configurable resource consumption.
5. Keep the host requirements minimal: Docker Engine and Docker Compose.
6. Provide a stable REST API and MCP interface independent of agent vendors.
7. Start as a modular monolith. Do not prematurely introduce microservices.
8. Make data export, backup, restore, retention, and deletion first-class.

## Architecture at a glance

- **Runtime:** Docker Compose
- **Backend:** TypeScript, Node.js 22, Fastify
- **Dashboard:** status, search, and snapshot pages on the `deferred` profile, loopback port 4002. It is not part of `docker compose up`.
- **Database:** PostgreSQL 17 + pgvector
- **Jobs/cache:** Redis 7.4 with AOF and `noeviction`. BullMQ is not wired yet. PostgreSQL remains the recovery authority.
- **Object storage:** named volume at `/var/lib/universal-brain`. M1 writes immutable SHA-256 objects under `objects/`.
- **Interfaces:** `GET /health/live`, `GET /health/ready`, `GET /api/v1`, `GET /api/v1/providers`, `POST /api/v1/bootstrap`, and the canonical routes under `/api/v1/organizations`. Those canonical routes require a bearer API key. MCP listens on `127.0.0.1:4001` and exposes `ingest_event`, `list_project_sessions`, and `get_session_transcript`.
- **Monorepo:** pnpm workspaces. Implemented apps include `@universal-brain/api`, `@universal-brain/worker`, `@universal-brain/mcp`, and `@universal-brain/dashboard`. The dashboard package has no runtime dependencies.
- **License:** Apache-2.0

## Host requirements

- Docker Engine with the Compose plugin
- Git
- Node.js 22 or newer and pnpm 10.0.0, only if you run lint, typecheck, or tests on the host. The Compose stack does not need them.

Configured container limits (guardrails, not a benchmark):

| Service | CPU | Memory |
| --- | --- | --- |
| postgres | 1.5 | 1 GB |
| redis | 0.5 | 384 MB |
| api | 1.0 | 768 MB |
| worker | 1.0 | 768 MB |

One idle sample on this machine, taken immediately after the volume-survival check on 2026-12-07, with no corpus loaded:

| Service | Observed CPU | Observed memory |
| --- | --- | --- |
| api | 0.02% | 39 MiB of the 768 MiB cap |
| worker | 0.00% | 40 MiB of the 768 MiB cap |
| redis | 1.01% | 4 MiB of the 384 MiB cap |
| postgres | 0.04% | 26 MiB of the 1 GB cap |

That sample is not a capacity guarantee. Containers still consume the host's CPU, RAM, disk, and network. Disk grows with retained source data. M1 ingestion is capped by `INGEST_MAX_BYTES` (default 1 MiB).

## Quick start

```bash
cp .env.example .env
# Set POSTGRES_PASSWORD to a long URL-safe value.
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:4000/health/live
curl -fsS http://127.0.0.1:4000/health/ready
curl -fsS http://127.0.0.1:4000/api/v1
```

PostgreSQL and Redis are on the internal network and are not published. The API publishes on `127.0.0.1:4000` unless `PUBLISH_BIND` is set in the untracked env file. Stop the stack without deleting data:

```bash
docker compose down
docker compose up -d
```

`docker compose down -v` deletes the named volumes. Do not use it unless you intend to discard data.

Prove that a database row survives recreation:

```bash
bash infrastructure/scripts/verify-persistence.sh
```

## Host checks

```bash
corepack enable
corepack prepare pnpm@10.0.0 --activate
pnpm install
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

`pnpm test` runs unit tests without Docker. Integration tests run when `DATABASE_URL` and `REDIS_URL` are set. To expose the databases only on loopback for that run:

```bash
docker compose -f compose.yaml -f compose.integration.yaml up -d postgres redis
DATABASE_URL="postgres://universal_brain:<password>@127.0.0.1:55432/universal_brain" \
REDIS_URL="redis://127.0.0.1:56379" \
REQUIRE_INTEGRATION=1 \
pnpm test
```

The integration overlay is opt-in. It publishes PostgreSQL and Redis on loopback and attaches a second network so those ports can be reached from the host. The default Compose file does not publish those ports and keeps both services on the internal network.

## Provider credentials

M0 accepts three optional API keys and does not call the providers:

- `ANTHROPIC_API_KEY` for Claude / Claude Code
- `OPENAI_API_KEY` for OpenAI
- `CURSOR_API_KEY` for Cursor

`GET /api/v1` reports whether each one is configured. It does not return the key. Config errors name the variable and do not print the value.

## Next tasks

Do these in order. Do not start a later item because an earlier one is unfinished.

1. Leave BullMQ until a consumer needs delayed retries. Today non-scan outbox rows are pushed to the Redis list `ub:m1:outbox`, and nothing reads that list. Extraction claims rows in PostgreSQL. PostgreSQL stays the recovery authority.
2. Embeddings and hybrid rank wait for a chosen provider. Keep them out of the API process. Leave `measured` false.
3. Live provider capture waits until each interface is verified. Backup encryption is opt-in via `BACKUP_ENCRYPTION_KEY`. MCP transcript reads and raw object reads are audited.

Search is `GET /search`. Snapshots are `GET /snapshots`, including one diff when `snapshotId` is set. Both use `DASHBOARD_API_KEY` on the server. Leave that variable unset and each page says it is not configured. The HTML does not contain the key. There is still no graph and no timeline.

## What this build does not do

- No LLM calls and no embedding writes. `rules/v1` reads `text/plain` and `application/json` only
- Project scans read `SCAN_ROOTS` only. A home directory, a parent of it, and any symlink are not scanned. Secret filenames are counted and not stored. The dashboard is off unless you start the `deferred` profile. It does not draw a graph or a timeline. A diff larger than 2 MiB is not shown.
- Backups are plaintext unless `BACKUP_ENCRYPTION_KEY` is set. There is no measured recovery-point or recovery-time objective. `POST /api/v1/organizations/:organizationId/exports` returns an id and counts, not dump bytes. Full backup and restore stay on `node packages/backup-engine/dist/cli.js` after `pnpm build`
- MCP tools remain `ingest_event`, `list_project_sessions`, and `get_session_transcript`
- API keys are hashed. The plaintext is returned once by bootstrap or key creation
- No claim of complete capture from Claude Code, Cursor, Codex, or Hermes. Those providers are listed as unsupported
- Resource profiles (`lite`, `standard`, `performance`) are configured CPU and memory caps. `GET /api/v1/organizations/:organizationId/operations` returns those caps, a process memory sample, and a backup-set count, with `measured: false`. That sample is not a production capacity guarantee.
- Raw bytes stay immutable. The worker projects them after the outbox row is already stored.

## Repository map

```text
apps/api              Fastify process
apps/worker           Outbox dispatch and rules/v1 extraction
apps/mcp              JSON-RPC adapter for ingest, sessions, and transcript
apps/dashboard        Status, search, and snapshot pages
packages/config       Environment parsing
packages/domain       Validation and ports
packages/database     Pool, migrations, canonical SQL
packages/raw-storage  Filesystem object store
packages/backup-engine  Backup, restore, and organization export
packages/ingestion-engine  Idempotent ingest and dispatch
packages/sdk          Generic REST client for ingest and JSONL import
infrastructure/       Compose assets, SQL migrations, persistence script
```

Other directories under `packages/` are reserved names, not installable packages yet.

## Data and privacy

Universal Brain only captures data that a user explicitly authorizes and that a source adapter can actually access. Credentials, access tokens, private keys, and other secrets must be excluded or redacted before any later provider call. M1 rejects secret-like payloads and does not call providers. Containerization does not make resource use disappear.

## License

Apache-2.0. See [`LICENSE`](LICENSE).
