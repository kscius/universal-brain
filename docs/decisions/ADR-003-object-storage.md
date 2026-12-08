# ADR-003: Persistent content-addressed object storage

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Store original large payloads and attachments in a persistent filesystem volume by default, addressed by SHA-256. Keep metadata and references in PostgreSQL.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Separates large immutable bytes from relational data and enables deduplication and integrity checks. Add S3-compatible backends later behind an interface.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
