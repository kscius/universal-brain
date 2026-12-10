#!/usr/bin/env bash
# Proves named volumes survive container recreation. Never passes -v to compose down.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

if [[ ! -f .env ]]; then
  echo "Missing .env. Copy .env.example and set POSTGRES_PASSWORD." >&2
  exit 1
fi

if grep -Eq '^POSTGRES_PASSWORD=replace-with-a-long-random-password[[:space:]]*$' .env; then
  echo "POSTGRES_PASSWORD is still the example placeholder." >&2
  exit 1
fi

marker_label="m0-$(date -u +%Y%m%dT%H%M%SZ)"
if [[ ! "$marker_label" =~ ^m0-[0-9T]+Z$ ]]; then
  echo "Refusing to use an unexpected marker label." >&2
  exit 1
fi

marker_id="00000000-0000-4000-8000-0000000000a0"

# The edge overlay is opt-in. Keep it on the same compose command so a
# persistence run does not drop the dashboard when the untracked env sets it.
compose() {
  if [[ -f compose.edge.yaml ]] && grep -Eq '^EDGE_HTTP_HOST=[^[:space:]]+' .env; then
    docker compose -f compose.yaml -f compose.edge.yaml --profile deferred "$@"
  else
    docker compose "$@"
  fi
}

assert_internal_ports() {
  local service published
  for service in postgres redis; do
    published="$(docker inspect "$(compose ps -q "$service")" --format '{{range $port, $bindings := .NetworkSettings.Ports}}{{if $bindings}}published{{end}}{{end}}')"
    if [[ "$published" == *published* ]]; then
      echo "${service} is published on the host. The default stack must keep it internal." >&2
      exit 1
    fi
  done
}

wait_ready() {
  local binding host_port
  binding="$(compose port api 4000)"
  case "$binding" in
    127.0.0.1:*|0.0.0.0:*) ;;
    *)
      echo "API publish is neither loopback nor all interfaces." >&2
      exit 1
      ;;
  esac
  host_port="${binding##*:}"
  node --input-type=module -e "const response = await fetch('http://127.0.0.1:${host_port}/health/ready'); if (!response.ok) { process.exit(1); } const body = await response.json(); if (body.status !== 'ready' || body.checks.pgvector !== 'ok') { process.exit(1); }"
  node --input-type=module -e "const response = await fetch('http://127.0.0.1:${host_port}/health/live'); if (!response.ok) process.exit(1);"
}

psql_exec() {
  compose exec -T postgres sh -eu -c 'psql -v ON_ERROR_STOP=1 -tA -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$1"' sh "$1"
}

echo "Starting M0 stack"
compose up --build -d --wait --wait-timeout 300
assert_internal_ports
wait_ready

appendonly="$(compose exec -T redis redis-cli CONFIG GET appendonly | tr -d '\r' | awk 'NR==2')"
policy="$(compose exec -T redis redis-cli CONFIG GET maxmemory-policy | tr -d '\r' | awk 'NR==2')"
if [[ "$appendonly" != "yes" || "$policy" != "noeviction" ]]; then
  echo "Redis persistence policy is ${appendonly:-missing}/${policy:-missing}; expected appendonly=yes and noeviction." >&2
  exit 1
fi

vector="$(psql_exec "SELECT extname FROM pg_extension WHERE extname = 'vector';" | tr -d '[:space:]')"
if [[ "$vector" != "vector" ]]; then
  echo "pgvector is not installed in the migrated database." >&2
  exit 1
fi

insert_sql="INSERT INTO persistence_markers (id, label) VALUES ('${marker_id}', '${marker_label}') ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label;"
psql_exec "$insert_sql" >/dev/null

redis_key="ub:m0:persistence"
redis_set="$(compose exec -T redis redis-cli SET "$redis_key" "$marker_label" | tr -d '\r')"
if [[ "$redis_set" != "OK" ]]; then
  echo "Failed to write Redis persistence marker." >&2
  exit 1
fi

echo "Recreating containers without deleting volumes"
compose down
compose up -d --wait --wait-timeout 180
assert_internal_ports
wait_ready

found="$(psql_exec "SELECT label FROM persistence_markers WHERE id = '${marker_id}';" | tr -d '[:space:]')"
if [[ "$found" != "$marker_label" ]]; then
  echo "Persistence marker did not survive recreation." >&2
  exit 1
fi

redis_found="$(compose exec -T redis redis-cli GET "$redis_key" | tr -d '\r')"
if [[ "$redis_found" != "$marker_label" ]]; then
  echo "Redis persistence marker did not survive recreation." >&2
  exit 1
fi

echo "persistence_ok label=${marker_label}"
echo "redis_ok appendonly=${appendonly} maxmemory-policy=${policy}"
echo "pgvector_ok"
docker stats --no-stream --format '{{.Name}} cpu={{.CPUPerc}} mem={{.MemUsage}}' $(compose ps -q)

if [[ "${PERSISTENCE_STOP_AFTER:-0}" == "1" ]]; then
  compose down
  echo "Containers stopped. Named volumes were kept."
else
  echo "Stack left running. Stop it with: docker compose down"
fi
