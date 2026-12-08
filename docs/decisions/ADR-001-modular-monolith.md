# ADR-001: Modular monolith first

- Status: Accepted
- Date: 2026-12-07

## Context

Universal Brain is a persistent, self-hosted memory system for multiple AI agents. The decision must support authorized complete source preservation, traceable derived knowledge, portable Compose deployment, and bounded resource use.

## Decision

Use a modular monolith with separately deployable adapters/workers where useful. Avoid independent microservices until operational or scaling evidence justifies them.

## Alternatives considered

Alternatives include a distributed microservice architecture, a dedicated graph database from day one, or treating summaries/embeddings as the primary memory. These are not selected for the initial architecture.

## Consequences

Microservices add deployment, network, consistency, and operational costs before boundaries are proven. Modules retain clear dependency boundaries while keeping local transactions straightforward.

## Validation / revisit triggers

Revisit only when production measurements, operational constraints, or concrete integration requirements demonstrate that this decision is no longer appropriate.
