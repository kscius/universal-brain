# Dashboard

The dashboard is a status page. It is not started by `docker compose up`.

```bash
docker compose --profile deferred up --build -d dashboard
curl -fsS http://127.0.0.1:4002/health/live
curl -fsS http://127.0.0.1:4002/
```

The process reads `GET /health/live`, `GET /health/ready`, `GET /api/v1`, and `GET /api/v1/providers` from the API. It does not receive `DATABASE_URL`, `REDIS_URL`, provider keys, or `BOOTSTRAP_TOKEN`. The HTML does not include those values.

Search, a graph, and a timeline are not on this page. This is not a Next.js app.

`GET /search` calls the existing knowledge search route when `DASHBOARD_API_KEY` is set. The key stays on the server. Leave it unset and the page says search is not configured. Snapshot list and diff are the next screen.
