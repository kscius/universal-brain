import { escapeHtml } from "./page.js";
import { readCapped, TIMEOUT_MS } from "./load.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LAYERS = new Set([
  "episodic",
  "project",
  "decision",
  "architectural",
  "semantic",
  "procedural",
]);

const STATUSES = new Set([
  "observed",
  "extracted",
  "inferred",
  "user_confirmed",
]);

export interface SearchHit {
  readonly statement: string;
  readonly layer: string;
  readonly epistemicStatus: string;
  readonly sha256: string;
}

export type SearchModel =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "form" }
  | { readonly kind: "invalid" }
  | { readonly kind: "denied" }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | {
      readonly kind: "results";
      readonly items: readonly SearchHit[];
      readonly more: boolean;
    };

export interface SearchRequest {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
  readonly q: string;
}

export function readApiKey(raw: string | undefined): string | null {
  if (raw === undefined || raw.trim() === "") return null;
  const key = raw.trim();
  if (key.length > 200 || /[\s]/.test(key)) {
    throw new Error("dashboard_api_key_invalid");
  }
  return key;
}

export function parseSearchRequest(
  params: URLSearchParams,
): SearchRequest | "empty" | "invalid" {
  const organizationId = params.get("organizationId") ?? "";
  const workspaceId = params.get("workspaceId") ?? "";
  const projectId = params.get("projectId") ?? "";
  const q = params.get("q") ?? "";
  if (
    organizationId === "" &&
    workspaceId === "" &&
    projectId === "" &&
    q === ""
  ) {
    return "empty";
  }
  if (
    !UUID.test(organizationId) ||
    !UUID.test(workspaceId) ||
    !UUID.test(projectId) ||
    q.trim() === "" ||
    q.length > 200
  ) {
    return "invalid";
  }
  return { organizationId, workspaceId, projectId, q: q.trim() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseSearchBody(body: unknown): {
  readonly items: readonly SearchHit[];
  readonly more: boolean;
} | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  const items: SearchHit[] = [];
  for (const entry of body.items.slice(0, 20)) {
    if (!isRecord(entry) || !isRecord(entry.citation)) return null;
    if (
      typeof entry.statement !== "string" ||
      entry.statement.length === 0 ||
      entry.statement.length > 2_000
    ) {
      return null;
    }
    if (typeof entry.layer !== "string" || !LAYERS.has(entry.layer))
      return null;
    if (
      typeof entry.epistemicStatus !== "string" ||
      !STATUSES.has(entry.epistemicStatus)
    ) {
      return null;
    }
    if (
      typeof entry.citation.sha256 !== "string" ||
      !/^[0-9a-f]{64}$/i.test(entry.citation.sha256)
    ) {
      return null;
    }
    items.push({
      statement: entry.statement,
      layer: entry.layer,
      epistemicStatus: entry.epistemicStatus,
      sha256: entry.citation.sha256,
    });
  }
  return { items, more: typeof body.nextCursor === "string" };
}

export async function loadSearch(
  origin: URL,
  request: SearchRequest,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SearchModel> {
  const url = new URL(
    `/api/v1/organizations/${request.organizationId}/workspaces/${request.workspaceId}/projects/${request.projectId}/knowledge/search`,
    origin,
  );
  url.searchParams.set("q", request.q);
  url.searchParams.set("limit", "20");
  try {
    const response = await fetchImpl(url, {
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { authorization: `Bearer ${apiKey}` },
    });
    if (response.status === 401 || response.status === 403)
      return { kind: "denied" };
    if (response.status === 404) return { kind: "missing" };
    if (response.status !== 200) return { kind: "unreadable" };
    const text = await readCapped(response);
    if (text === null) return { kind: "unreadable" };
    const parsed = parseSearchBody(JSON.parse(text) as unknown);
    if (!parsed) return { kind: "unreadable" };
    return { kind: "results", items: parsed.items, more: parsed.more };
  } catch {
    return { kind: "unreadable" };
  }
}

function field(name: string, label: string): string {
  return `<label>${escapeHtml(label)} <input name="${escapeHtml(name)}"></label>`;
}

export function renderSearch(model: SearchModel): string {
  const form = `<form method="get" action="/search">
${field("organizationId", "Organization")}
${field("workspaceId", "Workspace")}
${field("projectId", "Project")}
${field("q", "Query")}
<button type="submit">Search</button>
</form>`;
  const body =
    model.kind === "unconfigured"
      ? "<p>Search is not configured.</p>"
      : model.kind === "invalid"
        ? `<p>The project address or query is not valid.</p>\n${form}`
        : model.kind === "denied"
          ? `<p>The key cannot read that project.</p>\n${form}`
          : model.kind === "missing"
            ? `<p>That project was not found.</p>\n${form}`
            : model.kind === "unreadable"
              ? `<p>Search could not be read.</p>\n${form}`
              : model.kind === "form"
                ? form
                : `${form}
${
  model.items.length === 0
    ? "<p>No matching records.</p>"
    : `<ul>
${model.items
  .map(
    (hit) =>
      `<li>${escapeHtml(hit.statement)} (${escapeHtml(hit.layer)}, ${escapeHtml(hit.epistemicStatus)}) <code>${escapeHtml(hit.sha256)}</code></li>`,
  )
  .join("\n")}
</ul>`
}
${model.more ? "<p>More results exist.</p>" : ""}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Universal Brain search</title>
</head>
<body>
<h1>Search</h1>
<p><a href="/">Status</a> <a href="/snapshots">Snapshots</a></p>
${body}
</body>
</html>
`;
}
