# ADR-014: Search and vector indexes are rebuildable

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Treat FTS chunks, embeddings, and derived graph projections as disposable/rebuildable from canonical records and source objects.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Never make indexes the only copy.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
