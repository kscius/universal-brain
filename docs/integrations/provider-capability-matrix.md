# Provider capability matrix

Do not assume that all clients expose identical events or history. Fill this table from verified interfaces and tests.

| Provider | Live event stream | Tool calls/results | Historical import | Attachments | File changes | Known gaps |
|---|---|---|---|---|---|---|
| Claude Code | No | No | No | No | No | No verified export interface in this build |
| Cursor | No | No | No | No | No | No verified history interface in this build |
| Codex | No | No | No | No | No | No verified export interface in this build |
| Hermes | No | No | No | No | No | No verified interface in this build |
| Generic MCP | Client push via `ingest_event` | Only the three registered tools | No | When the client uploads bytes | When the client sends them | MCP is not a full conversation export |
| REST SDK | Yes, when the client calls ingest | Yes, when the client sends them | No | Yes, when uploaded | Yes, when sent | Requires an API key |
| JSONL file | No | No | Yes | Yes | No | One JSON object per line; see `GET /api/v1/providers` |

Each adapter must expose a machine-readable capability descriptor and tests proving its claims.
