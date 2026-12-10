# Docker Compose deployment

## Bootstrap

```bash
cp .env.example .env
# Set a unique, long, URL-safe POSTGRES_PASSWORD.
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:4000/health/ready
```

`docker compose up` starts PostgreSQL, Redis, the API, the worker, and MCP. The dashboard is on the `deferred` profile and is not started by that command. Start the dashboard with `docker compose --profile deferred up --build -d dashboard`. It serves `/`, `/search`, and `/snapshots`.

## Persistence

Named volumes:
- `postgres_data`
- `redis_data`
- `object_data` (filesystem object store mounted by the API, worker, and MCP)

Do not run `docker compose down -v` unless you intend to delete persistent volumes. For normal shutdown use `docker compose down`.

## Ports

PostgreSQL and Redis are internal-only. Published app ports use loopback unless `PUBLISH_BIND` is set in the untracked env file:
- REST API: 127.0.0.1:4000
- MCP: 127.0.0.1:4001
- Dashboard, only with the `deferred` profile: 127.0.0.1:4002

`compose.edge.yaml` is opt-in. It attaches only the dashboard to the external proxy network and sets a Traefik route from `EDGE_HTTP_HOST`. That hostname stays in the untracked env file. Do not expose database or Redis ports publicly.

## Resource limits

The Compose values are initial guardrails, not benchmark claims. The default file is the `standard` profile. `compose.lite.yaml` and `compose.performance.yaml` override CPU, memory, Redis `maxmemory`, and `RESOURCE_PROFILE` only. Example:

```bash
docker compose -f compose.yaml -f compose.lite.yaml up -d
```

`GET /api/v1/organizations/:organizationId/operations` reports the profile the process loaded and a process memory sample. `measured` stays false. See `docs/operations/resource-profiles.md`.
