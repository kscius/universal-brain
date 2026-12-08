# Docker Compose deployment

## Bootstrap

```bash
cp .env.example .env
# Set a unique, long, URL-safe POSTGRES_PASSWORD.
docker compose up --build -d
docker compose ps
curl -fsS http://127.0.0.1:4000/health/ready
```

M0 starts PostgreSQL, Redis, the API, and the worker. MCP and the dashboard are on the `deferred` profile and are not started by that command.

## Persistence

Named volumes:
- `postgres_data`
- `redis_data`
- `object_data` (used by application services when implemented)

Do not run `docker compose down -v` unless you intend to delete persistent volumes. For normal shutdown use `docker compose down`.

## Ports

PostgreSQL and Redis are internal-only. Planned app ports bind to loopback:
- REST API: 127.0.0.1:4000
- Dashboard and MCP: not published in M0

Place a reverse proxy/TLS termination in front only when remote access is deliberately configured. Do not expose database or Redis ports publicly.

## Resource limits

The Compose values are initial guardrails, not benchmark claims. Validate actual support on the target Compose implementation and tune by profile.
