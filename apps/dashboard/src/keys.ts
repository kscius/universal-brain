import { escapeHtml } from "./page.js";
import { appDocument } from "./shell.js";
import { TIMEOUT_MS } from "./load.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCOPES = new Set(["admin", "ingest", "read"]);

export interface KeyAdmin {
  readonly apiKey: string;
  readonly organizationId: string;
}

export type KeyPage =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "form"; readonly message: string | null }
  | {
      readonly kind: "created";
      readonly name: string;
      readonly secret: string;
    };

export function parseKeyRequest(
  form: URLSearchParams,
): { readonly name: string; readonly scopes: readonly string[] } | "invalid" {
  const name = (form.get("name") ?? "").trim();
  const scopes = form
    .getAll("scopes")
    .map((scope) => scope.trim())
    .filter(
      (scope, index, all) => SCOPES.has(scope) && all.indexOf(scope) === index,
    );
  if (name.length < 1 || name.length > 200 || scopes.length === 0)
    return "invalid";
  return { name, scopes };
}

export async function createApiKey(
  origin: URL,
  admin: KeyAdmin,
  input: { readonly name: string; readonly scopes: readonly string[] },
  fetchImpl: typeof fetch,
): Promise<{ readonly name: string; readonly secret: string } | null> {
  if (!UUID.test(admin.organizationId)) return null;
  const url = new URL(
    `/api/v1/organizations/${admin.organizationId}/keys`,
    origin,
  );
  const response = await fetchImpl(url, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: {
      authorization: `Bearer ${admin.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ name: input.name, scopes: input.scopes }),
  });
  if (response.status !== 201) return null;
  const body = (await response.json()) as unknown;
  if (typeof body !== "object" || body === null) return null;
  const record = body as { name?: unknown; apiKey?: unknown };
  if (typeof record.name !== "string" || typeof record.apiKey !== "string") {
    return null;
  }
  if (!record.apiKey.startsWith("ub_") || /\s/.test(record.apiKey)) return null;
  return { name: record.name, secret: record.apiKey };
}

export function renderKeys(model: KeyPage): string {
  const form = `<form method="post" action="/keys">
<label for="key-name">Name <input id="key-name" name="name" autocomplete="off" required maxlength="200"></label>
<fieldset>
<legend>Scopes</legend>
<label><input type="checkbox" name="scopes" value="read" checked> read</label>
<label><input type="checkbox" name="scopes" value="ingest" checked> ingest</label>
<label><input type="checkbox" name="scopes" value="admin"> admin</label>
</fieldset>
<button type="submit">Create Key</button>
</form>
<p>The secret is shown once. Put it in the MCP client as a bearer token. This page does not store it. Each system has its own connection key and activity on <a href="/systems">Systems</a>.</p>`;
  const body =
    model.kind === "unconfigured"
      ? `<p class="notice">Key creation is not configured.</p>`
      : model.kind === "created"
        ? `<p class="notice">Key ${escapeHtml(model.name)} was created. Copy it now.</p>
<pre translate="no">${escapeHtml(model.secret)}</pre>
${form}`
        : `${model.message ? `<p class="alert" role="alert">${escapeHtml(model.message)}</p>` : ""}
${form}`;
  return appDocument({
    title: "Keys · Universal Brain",
    active: "keys",
    main: `<header class="pagehead"><p class="kicker">Access</p><h1>Keys</h1></header>
${body}`,
  });
}
