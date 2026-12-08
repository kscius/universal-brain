# ADR-002: PostgreSQL and pgvector as canonical structured platform

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Use PostgreSQL for canonical relational data, full-text search, relational graph relations, and pgvector embeddings.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

A single database simplifies deployment and backup. Revisit specialized search/graph stores only after measured bottlenecks.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
