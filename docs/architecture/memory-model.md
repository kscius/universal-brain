# Memory model

## Core rule

Raw source is preserved separately from derived knowledge. Summaries, embeddings, extracted entities, and graph edges are indexes/projections, not substitutes for original material.

## Seven layers

### L1 Raw
Conversation events, user/assistant messages, tool calls/results, files, documents, project imports, and artifacts. Preserve exact bytes where practical plus normalized metadata.

### L2 Episodic
Sessions, tasks, work episodes, execution events, failures, solutions, and outcomes. Maintain event order and provider identifiers.

### L3 Project
Project purpose, repository metadata, languages, frameworks, directory manifests, modules, dependencies, conventions, and current state.

### L4 Decision
Decision statement, status, date, context, alternatives, rationale, consequences, owner/source, and superseded decision links.

### L5 Architectural
Components, services, packages, boundaries, contracts, data flows, dependencies, and architecture snapshots.

### L6 Semantic
Entities, concepts, facts, relationships, business rules, aliases, and confidence/provenance.

### L7 Procedural
Commands, workflows, coding conventions, operational procedures, runbooks, and reusable instructions.

## Provenance requirements

Each derived item should identify:
- source object/event/message IDs,
- source provider and adapter version,
- project/session scope,
- extraction model/rule version,
- created/updated timestamps,
- confidence and epistemic status (observed, extracted, inferred, user-confirmed),
- supersession/conflict links where applicable.

## Project structure snapshots

The project indexer should:
- scan only explicitly authorized project roots,
- create a directory/file manifest,
- record file metadata and hashes,
- detect additions, modifications, and deletions,
- avoid reprocessing unchanged content,
- associate snapshots with Git commits when available,
- preserve selected file content as source objects subject to exclusions.

Git remains the source-control history. Universal Brain stores contextual manifests, selected content, and links to project evolution; it is not a replacement for Git.

M4 implements that indexer without an LLM and without embedding writes. `SCAN_ROOTS` is a colon-separated allowlist. Registration stores the real path only when it sits inside an entry that is not the home directory and not a parent of it. The scan does not follow symlinks, does not execute Git, and reads `.git/HEAD` plus one loose ref when both are present. Text within `INGEST_MAX_BYTES` is stored once per SHA-256. A later scan of the same bytes records `unchanged` and does not write the object again. `.env` files, private-key names, and secret-like text are counted as `skipped_secret`. The diff of a snapshot against the previous one lists added, modified, and deleted paths. The deferred dashboard renders that diff. The worker consumes a `project.scan` outbox row. The first failure releases that row. The previous snapshot stays in place.

## Capture limitations

Every provider adapter must publish a capability matrix: available event types, completeness, attachment handling, historical import support, and known gaps. Do not infer missing tool output or claim full transcripts when only partial events are exposed.

## Rule extractor v1

`rules` version `v1` runs in the worker after outbox dispatch. It reads stored bytes and does not modify them. `text/plain` and `application/json` are parsed. Any other media type records an extracted run with zero knowledge rows.

Blocks are separated by a blank line. The first line of a block is one of:

- `@episode <text>` — episodic, observed
- `@project <text>` — project, extracted
- `@decision <text>` — decision, extracted. Optional lines: `status:`, `context:`, `alternatives:`, `rationale:`, `confidence:`
- `@architecture <name> depends on <name>` — architectural record, two component entities, one `depends_on` relation
- `@procedure <title>` — procedural. Following `step:` lines are stored as text, not executed
- `@entity <name> kind=<token>` — semantic entity
- `@fact <subject> | <predicate> | <object>` — semantic fact

Text with no markers becomes one observed episodic record. A second fact with the same project, subject, and predicate and a different object stays beside the first and links `conflict_with`. It does not overwrite it. `POST .../knowledge/:id/confirm` with an admin key sets `user_confirmed` and marks the linked row superseded.

Search is lexical: `plainto_tsquery('simple', $query)` plus organization, project, and optional layer filters. Each hit cites `sourceObjectId`, `eventId`, and `sha256`. This slice does not write or query embeddings. The deferred dashboard calls that route from `GET /search` and calls the snapshot list and diff reads from `GET /snapshots`. `DASHBOARD_API_KEY` stays on the server. The diff of a snapshot against the previous one is the added, modified, and deleted paths. The dashboard does not draw a graph or a timeline.
