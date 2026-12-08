# MCP contract principles

**M0 status:** no MCP server is running and none of the tools below exist. The list is a contract for a later milestone. Do not point a client at this repository expecting these tools to respond.

MCP is an adapter over application use cases, not the domain itself.

Initial tool candidates:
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
