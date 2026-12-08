# Dashboard stub

M0 does not serve a dashboard.

`apps/dashboard/Dockerfile` is an image that prints that fact and exits. It is behind the Compose profile `deferred`, publishes no port, and is not part of `docker compose up --build`.

The Next.js UI belongs to a later milestone.
