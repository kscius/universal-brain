# MCP contract principles

**M2 status:** the Compose `mcp` service listens on `127.0.0.1:4001` and accepts `POST /mcp` with `Authorization: Bearer <api key>`. Registered tools are `ingest_event`, `list_project_sessions`, and `get_session_transcript`. The other names below are not registered and are not the next build. The ordered work is the "Next tasks" section of the README.

MCP is an adapter over application use cases, not the domain itself.

Unregistered names. Not a build queue:
- `search_knowledge`
- `recall_project_context`
- `get_memory`
- `get_decision`
- `list_project_sessions`
- `get_session_transcript`
- `record_memory`
- `ingest_event`
- `get_project_structure`
- `get_related_entities`

Every tool must:
- enforce the caller's key scopes,
- accept explicit project scope where ambiguity exists,
- return provenance/source links,
- limit result size,
- avoid exposing secrets,
- clearly distinguish source facts from inferred/extracted knowledge.

Do not expose destructive deletion or broad filesystem scanning as unrestricted MCP tools.
