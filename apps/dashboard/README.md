# Dashboard

The dashboard serves status, search, and snapshots. It is not started by `docker compose up`.

```bash
docker compose --profile deferred up --build -d dashboard
curl -fsS http://127.0.0.1:4002/health/live
curl -fsS http://127.0.0.1:4002/
```

To publish the dashboard through the existing proxy, add `-f compose.edge.yaml` and set `EDGE_HTTP_HOST` in the untracked env file. The hostname is not stored in this repository. That overlay sets `DASHBOARD_REQUIRE_LOGIN=true`. Until the password is accepted, the process serves only the sign-in form. Status, search, snapshots, and key creation stay behind that session. The new key secret is shown once and is the bearer token for MCP.

The process reads `GET /health/live`, `GET /health/ready`, `GET /api/v1`, and `GET /api/v1/providers` from the API. It does not receive `DATABASE_URL`, `REDIS_URL`, provider keys, or `BOOTSTRAP_TOKEN`. The HTML does not include those values.

A graph and a timeline are not on this page. This is not a Next.js app.

`GET /search` calls the existing knowledge search route when `DASHBOARD_API_KEY` is set. `GET /snapshots` lists snapshots from the existing indexer read and, when `snapshotId` is a UUID, shows that snapshot's added, modified, and deleted paths. The key stays on the server. Leave it unset and each page says it is not configured. A diff larger than 2 MiB is not shown.
