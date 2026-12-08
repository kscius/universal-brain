# Provider capability matrix

Do not assume that all clients expose identical events or history. Fill this table from verified interfaces and tests.

| Provider | Live event stream | Tool calls/results | Historical import | Attachments | File changes | Known gaps |
|---|---|---|---|---|---|---|
| Claude Code | TBD | TBD | TBD | TBD | TBD | Verify supported hooks/export interfaces |
| Cursor | TBD | TBD | TBD | TBD | TBD | Verify supported interfaces and history access |
| Codex | TBD | TBD | TBD | TBD | TBD | Verify supported hooks/MCP/import path |
| Hermes | TBD | TBD | TBD | TBD | TBD | Verify supported interfaces |
| Generic MCP | Depends on client/server | Depends on client/server | No universal guarantee | Depends | Depends | MCP is not automatically a full conversation export |
| REST SDK | Yes, when client sends events | Yes, when client sends events | Client-defined | Yes, when uploaded | Yes, when sent | Requires explicit integration |
| File import | N/A | N/A | Yes, supported formats only | Yes | Depends on format | Parsing limitations must be documented |

Each adapter must expose a machine-readable capability descriptor and tests proving its claims.
