# ADR-004: Redis is not a source of truth

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Use Redis/BullMQ for execution transport and bounded cache only. Durable outbox and job lifecycle records live in PostgreSQL.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Redis loss must not cause loss of accepted ingestion work.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
