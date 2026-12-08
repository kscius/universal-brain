# MCP adapter

The MCP service is a JSON-RPC adapter on port 4001. It registers `ingest_event`, `list_project_sessions`, and `get_session_transcript`. Callers send `Authorization: Bearer <api key>`. It does not register knowledge or filesystem tools.
