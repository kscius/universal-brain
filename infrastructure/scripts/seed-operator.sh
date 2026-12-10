#!/usr/bin/env bash
# Creates one local operator on the loopback API. The plaintext stays in
# ~/.config/universal-brain/operator.env (mode 0600) and is not printed.
set -euo pipefail

file="${OPERATOR_SECRET_FILE:-${HOME}/.config/universal-brain/operator.env}"
base="${API_BASE:-http://127.0.0.1:4000}"

case "$base" in
  http://127.0.0.1:*|http://localhost:*) ;;
  *)
    echo "Refusing to seed a non-loopback API." >&2
    exit 1
    ;;
esac

if [[ -f "$file" ]] && grep -q '^DASHBOARD_API_KEY=ub_' "$file" && grep -q '^PROJECT_ID=' "$file"; then
  echo "operator file already present"
  exit 0
fi

if [[ ! -f "$file" ]]; then
  if [[ -z "${BOOTSTRAP_TOKEN:-}" || ${#BOOTSTRAP_TOKEN} -lt 20 || "$BOOTSTRAP_TOKEN" =~ [[:space:]] ]]; then
    echo "BOOTSTRAP_TOKEN must be set, at least 20 characters, and contain no spaces." >&2
    exit 1
  fi
fi

umask 077
mkdir -p "$(dirname "$file")"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [[ ! -f "$file" ]]; then
  code="$(curl -sS -o "$work/bootstrap.json" -w "%{http_code}" \
    -X POST "${base}/api/v1/bootstrap" \
    -H "authorization: Bearer ${BOOTSTRAP_TOKEN}" \
    -H "content-type: application/json" \
    -d '{"organizationName":"Local","keyName":"operator"}')"
  if [[ "$code" != "201" ]]; then
    echo "bootstrap failed with status ${code}" >&2
    exit 1
  fi
fi

API_BASE="$base" SECRET_FILE="$file" WORK="$work" python3 - <<'PY'
import json
import os
import urllib.error
import urllib.request
from pathlib import Path

base = os.environ["API_BASE"]
dest = Path(os.environ["SECRET_FILE"])
work = Path(os.environ["WORK"])

def load_env(path: Path) -> dict[str, str]:
    if not path.exists():
        return {}
    values: dict[str, str] = {}
    for line in path.read_text().splitlines():
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key] = value
    return values

def post(path: str, payload: dict[str, object], key: str) -> dict[str, object]:
    request = urllib.request.Request(
        base + path,
        data=json.dumps(payload).encode(),
        headers={
            "authorization": f"Bearer {key}",
            "content-type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request) as response:
            body = json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        raise SystemExit(f"request failed with status {error.code}") from None
    if not isinstance(body, dict):
        raise SystemExit("request returned an unexpected body")
    return body

values = load_env(dest)
if "ORGANIZATION_ID" not in values:
    boot = json.loads((work / "bootstrap.json").read_text())
    values = {
        "ORGANIZATION_ID": str(boot["organizationId"]),
        "OPERATOR_API_KEY": str(boot["apiKey"]),
    }

org = values["ORGANIZATION_ID"]
admin = values["OPERATOR_API_KEY"]

if "WORKSPACE_ID" not in values:
    created = post(
        f"/api/v1/organizations/{org}/workspaces",
        {"name": "local"},
        admin,
    )
    values["WORKSPACE_ID"] = str(created["id"])

if "PROJECT_ID" not in values:
    created = post(
        f"/api/v1/organizations/{org}/workspaces/{values['WORKSPACE_ID']}/projects",
        {"name": "cursor"},
        admin,
    )
    values["PROJECT_ID"] = str(created["id"])

if "AGENT_ID" not in values:
    created = post(
        f"/api/v1/organizations/{org}/workspaces/{values['WORKSPACE_ID']}/projects/{values['PROJECT_ID']}/agents",
        {"name": "cursor", "provider": "cursor"},
        admin,
    )
    values["AGENT_ID"] = str(created["id"])

if "DASHBOARD_API_KEY" not in values:
    created = post(
        f"/api/v1/organizations/{org}/keys",
        {"name": "dashboard", "scopes": ["read"]},
        admin,
    )
    values["DASHBOARD_API_KEY"] = str(created["apiKey"])

order = [
    "ORGANIZATION_ID",
    "WORKSPACE_ID",
    "PROJECT_ID",
    "AGENT_ID",
    "OPERATOR_API_KEY",
    "DASHBOARD_API_KEY",
]
dest.write_text("".join(f"{key}={values[key]}\n" for key in order))
dest.chmod(0o600)
print("operator file written")
PY
