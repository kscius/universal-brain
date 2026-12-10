# Resource profiles

`RESOURCE_PROFILE` is `lite`, `standard`, or `performance`. The default is `standard`, which matches the CPU and memory caps in `compose.yaml`.

| Profile | How to select it | Worker batch |
| --- | --- | --- |
| standard | `docker compose up -d` | 10 |
| lite | `docker compose -f compose.yaml -f compose.lite.yaml up -d` | 5 |
| performance | `docker compose -f compose.yaml -f compose.performance.yaml up -d` | 10 |

The overlays change container caps and the profile name. They do not change published ports, volumes, or networks. Performance does not raise the worker batch above the standard value.

These numbers are configured guardrails. They are not a measured capacity guarantee. An admin key can call `GET /api/v1/organizations/:organizationId/operations`. The response includes the caps, the API process `rssBytes` and `heapUsedBytes` (not container or database memory), backup retention, the count of `backup-*` directory names, `outbox.open` (pending plus claimed rows), and `outbox.dead` (rows with status `dead`). Both outbox counts are for the whole instance, not the organization in the URL. `measured` is false. The response does not include filesystem paths, secrets, or outbox payloads.

A host unit test holds a 1 MiB buffer and fails if that process exceeds 512 MiB RSS or 256 MiB heap. That is a regression ceiling for the test process, not a production benchmark.

A host test runs `extractRulesV1` on 32 blank-line-separated `@fact` blocks and fails if that call takes 250ms or longer. That is a regression ceiling for the extractor, not a production benchmark. `measured` stays false.

The status page stays on the deferred Compose profile. It is not part of the measured resource sample. MCP transcript reads and raw object byte reads are audited.
