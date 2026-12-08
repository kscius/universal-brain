# MCP stub

M0 does not run an MCP server and does not register any MCP tools.

`apps/mcp/Dockerfile` is an image that prints that fact and exits. It is behind the Compose profile `deferred`, publishes no port, and is not part of `docker compose up --build`.

The tool list in `docs/mcp/README.md` is a later contract, not an implemented surface.
