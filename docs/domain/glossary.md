# Domain glossary

- **Organization:** top-level tenant boundary.
- **Workspace:** collaboration and access boundary within an organization.
- **Project:** repository/product context.
- **Agent:** client identity such as Claude Code, Cursor, Codex, Hermes, or a custom client.
- **Session:** bounded interaction/work episode from a source agent.
- **Event:** normalized occurrence such as message, tool call, tool result, file change, or lifecycle event.
- **Source object:** immutable original bytes or payload preserved in object storage.
- **Memory:** derived or user-authored knowledge record with provenance.
- **Decision:** explicit choice with context, alternatives, rationale, and status.
- **Entity:** identifiable concept/person/system/module/product/etc. within authorized project knowledge.
- **Relation:** typed relationship between entities or knowledge records.
- **Snapshot:** point-in-time project manifest and selected file/object references.
- **Outbox event:** durable database record awaiting dispatch to asynchronous processing.
- **Projection:** derived representation such as embedding, summary, graph edge, or search chunk.
