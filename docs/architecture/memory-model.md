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

## Capture limitations

Every provider adapter must publish a capability matrix: available event types, completeness, attachment handling, historical import support, and known gaps. Do not infer missing tool output or claim full transcripts when only partial events are exposed.
