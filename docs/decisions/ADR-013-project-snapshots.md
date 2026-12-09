# ADR-013: Incremental project snapshots

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Track authorized project manifests, file hashes, changes, and optional Git commit linkage. Avoid rescanning unchanged content.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Git remains source control; snapshots add contextual knowledge. The deferred dashboard lists those snapshots and renders one diff. It does not replace Git.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
