# ADR-012: Transactional outbox for ingestion

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Persist source metadata and outbox event in one PostgreSQL transaction; dispatch to BullMQ asynchronously.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Prevents accepted work from being lost when Redis/worker is unavailable.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
