# Infrastructure scripts

Operational scripts must be idempotent, documented, and safe by default. Destructive scripts require explicit confirmation and must never delete named volumes implicitly.

`verify-persistence.sh` writes a `persistence_markers` row, runs `docker compose down` and `docker compose up` without `-v`, and checks that the row is still there. It also checks that pgvector is installed, Redis has AOF and `noeviction`, and that PostgreSQL and Redis are not published.

`seed-operator.sh` calls loopback bootstrap once, then creates a workspace, a project, a cursor agent, and a read-scoped dashboard key. The plaintext is written to `~/.config/universal-brain/operator.env` with mode 0600. If that file already has the dashboard key, the script does nothing. It does not print the keys.