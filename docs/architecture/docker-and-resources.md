# Docker and resource isolation

## Host requirements

The host should need Docker Engine/compatible runtime, Compose, and disk capacity. Do not require host-installed PostgreSQL, Redis, Node.js, Python, or local model runtime for the default deployment.

## Isolation defaults

- No `network_mode: host`.
- No privileged containers.
- Internal-only database and Redis network.
- Bind application ports to `127.0.0.1` by default.
- Persistent named volumes.
- Non-root application containers when Dockerfiles are introduced.
- Read-only mounts for project indexing.
- No broad home-directory mounts.
- Health checks and restart policies.

## Resource controls

Compose currently provides conservative example limits for infrastructure and planned app services. These are starting guardrails, not validated minimum system requirements. Benchmark under representative corpus size and concurrency before publishing formal Lite/Standard/Performance requirements.

Required engineering controls:
- bounded worker concurrency,
- queue backpressure,
- bounded caches,
- streaming and cursor pagination,
- batch embeddings,
- maximum upload and file sizes,
- configurable CPU/RAM limits,
- graceful shutdown,
- clear disk usage and retention visibility.

## Important limitation

Docker does not make resource consumption disappear. It isolates processes and constrains configured resources, but all containers still consume the host's CPU, RAM, disk, and network. Disk usage can grow substantially if raw source retention is enabled; provide quotas, retention controls, export, and deletion.
