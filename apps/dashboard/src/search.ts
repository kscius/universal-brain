import { escapeHtml } from "./page.js";
import { appDocument } from "./shell.js";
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

export interface SearchFields {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
  readonly q: string;
}

function clip(value: string, max: number): string {
  return value.slice(0, max);
}

function field(name: string, label: string, value: string): string {
  const spell = name === "q" ? "" : ` spellcheck="false"`;
  const placeholder = name === "q" ? ` placeholder="phrase or statement…"` : "";
  return `<label>${escapeHtml(label)} <input name="${escapeHtml(name)}" value="${escapeHtml(value)}" autocomplete="off"${spell}${placeholder}></label>`;
}

export function renderSearch(
  model: SearchModel,
  fields?: SearchFields,
): string {
  const values = {
    organizationId: clip(fields?.organizationId ?? "", 80),
    workspaceId: clip(fields?.workspaceId ?? "", 80),
    projectId: clip(fields?.projectId ?? "", 80),
    q: clip(fields?.q ?? "", 200),
  };
  const form = `<form class="query" method="get" action="/search">
<div class="fields">
${field("organizationId", "Organization", values.organizationId)}
${field("workspaceId", "Workspace", values.workspaceId)}
${field("projectId", "Project", values.projectId)}
${field("q", "Query", values.q)}
</div>
<button type="submit">Search</button>
</form>`;
  const body =
    model.kind === "unconfigured"
      ? `<p class="notice">Search is not configured.</p>`
      : model.kind === "invalid"
        ? `<p class="alert" role="alert">The project address or query is not valid.</p>\n${form}`
        : model.kind === "denied"
          ? `<p class="alert" role="alert">The key cannot read that project.</p>\n${form}`
          : model.kind === "missing"
            ? `<p class="notice">That project was not found.</p>\n${form}`
            : model.kind === "unreadable"
              ? `<p class="notice">Search could not be read.</p>\n${form}`
              : model.kind === "form"
                ? form
                : `${form}
${
  model.items.length === 0
    ? `<p class="empty">No matching records.</p>`
    : `<ul class="hits">
${model.items
  .map(
    (hit) =>
      `<li><p>${escapeHtml(hit.statement)}</p><p class="meta">${escapeHtml(hit.layer)} · ${escapeHtml(hit.epistemicStatus)}</p><code translate="no">${escapeHtml(hit.sha256)}</code></li>`,
  )
  .join("\n")}
</ul>`
}
${model.more ? "<p>More results exist.</p>" : ""}`;
  return appDocument({
    title: "Search · Universal Brain",
    active: "search",
    main: `<header class="pagehead"><p class="kicker">Records</p><h1>Search</h1></header>
${body}`,
  });
}
