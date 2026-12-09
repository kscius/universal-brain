import { escapeHtml } from "./page.js";
import { readCapped, TIMEOUT_MS } from "./load.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const GIT = /^[0-9a-f]{40}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const CURSOR = /^[A-Za-z0-9_-]{1,512}$/;

export const SNAPSHOT_BODY_CAP = 2 * 1024 * 1024;
const LIST_MAX = 20;
const DIFF_MAX = 4_000;
const PATH_MAX = 512;

export interface SnapshotQuery {
  readonly organizationId: string;
  readonly workspaceId: string;
  readonly projectId: string;
  readonly snapshotId: string | null;
  readonly cursor: string | null;
}

export interface SnapshotRow {
  readonly id: string;
  readonly createdAt: string;
  readonly gitCommit: string | null;
}

export interface SnapshotDiffView {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly deleted: readonly string[];
}

export type DiffSection =
  | { readonly kind: "none" }
  | { readonly kind: "missing" }
  | { readonly kind: "denied" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "diff"; readonly diff: SnapshotDiffView };

export type SnapshotModel =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "form" }
  | { readonly kind: "invalid" }
  | { readonly kind: "denied" }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | {
      readonly kind: "list";
      readonly query: SnapshotQuery;
      readonly items: readonly SnapshotRow[];
      readonly nextCursor: string | null;
      readonly diff: DiffSection;
    };

export function parseSnapshotRequest(
  params: URLSearchParams,
): SnapshotQuery | "empty" | "invalid" {
  const organizationId = params.get("organizationId") ?? "";
  const workspaceId = params.get("workspaceId") ?? "";
  const projectId = params.get("projectId") ?? "";
  const snapshotId = params.get("snapshotId") ?? "";
  const cursor = params.get("cursor") ?? "";
  if (
    organizationId === "" &&
    workspaceId === "" &&
    projectId === "" &&
    snapshotId === "" &&
    cursor === ""
  ) {
    return "empty";
  }
  if (
    !UUID.test(organizationId) ||
    !UUID.test(workspaceId) ||
    !UUID.test(projectId) ||
    (snapshotId !== "" && !UUID.test(snapshotId)) ||
    (cursor !== "" && !CURSOR.test(cursor))
  ) {
    return "invalid";
  }
  return {
    organizationId,
    workspaceId,
    projectId,
    snapshotId: snapshotId === "" ? null : snapshotId,
    cursor: cursor === "" ? null : cursor,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function displayPath(value: unknown): string | null {
  if (
    typeof value !== "string" ||
    value.length < 1 ||
    value.length > PATH_MAX
  ) {
    return null;
  }
  if (hasControlCharacter(value)) return null;
  if (value.startsWith("/") || value.includes("\\") || value.includes("..")) {
    return null;
  }
  return value;
}

function pathList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length > DIFF_MAX) return null;
  const paths: string[] = [];
  for (const entry of value) {
    const path = displayPath(entry);
    if (path === null) return null;
    paths.push(path);
  }
  return paths;
}

export function parseSnapshotList(body: unknown): {
  readonly items: readonly SnapshotRow[];
  readonly nextCursor: string | null;
} | null {
  if (!isRecord(body) || !Array.isArray(body.items)) return null;
  if (body.items.length > LIST_MAX) return null;
  const items: SnapshotRow[] = [];
  for (const entry of body.items) {
    if (!isRecord(entry)) return null;
    if (typeof entry.id !== "string" || !UUID.test(entry.id)) return null;
    if (
      typeof entry.createdAt !== "string" ||
      !ISO_TIME.test(entry.createdAt)
    ) {
      return null;
    }
    if (entry.gitCommit !== null && typeof entry.gitCommit !== "string") {
      return null;
    }
    if (typeof entry.gitCommit === "string" && !GIT.test(entry.gitCommit)) {
      return null;
    }
    items.push({
      id: entry.id,
      createdAt: entry.createdAt,
      gitCommit: entry.gitCommit,
    });
  }
  if (body.nextCursor === null || body.nextCursor === undefined) {
    return { items, nextCursor: null };
  }
  if (typeof body.nextCursor !== "string" || !CURSOR.test(body.nextCursor)) {
    return null;
  }
  return { items, nextCursor: body.nextCursor };
}

export function parseSnapshotDiff(body: unknown): SnapshotDiffView | null {
  if (!isRecord(body)) return null;
  const added = pathList(body.added);
  const modified = pathList(body.modified);
  const deleted = pathList(body.deleted);
  if (!added || !modified || !deleted) return null;
  return { added, modified, deleted };
}

async function readJson(
  url: URL,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<{ readonly status: number; readonly body: unknown } | "unreadable"> {
  const response = await fetchImpl(url, {
    redirect: "error",
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { authorization: `Bearer ${apiKey}` },
  });
  if (response.status === 401 || response.status === 403) {
    return { status: response.status, body: null };
  }
  if (response.status === 404) return { status: 404, body: null };
  if (response.status !== 200) return "unreadable";
  const text = await readCapped(response, SNAPSHOT_BODY_CAP);
  if (text === null) return "unreadable";
  try {
    return { status: 200, body: JSON.parse(text) as unknown };
  } catch {
    return "unreadable";
  }
}

function projectUrl(origin: URL, query: SnapshotQuery, suffix: string): URL {
  const url = new URL(
    `/api/v1/organizations/${query.organizationId}/workspaces/${query.workspaceId}/projects/${query.projectId}${suffix}`,
    origin,
  );
  return url;
}

export async function loadSnapshots(
  origin: URL,
  query: SnapshotQuery,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SnapshotModel> {
  const listUrl = projectUrl(origin, query, "/snapshots");
  listUrl.searchParams.set("limit", "20");
  if (query.cursor) listUrl.searchParams.set("cursor", query.cursor);
  try {
    const list = await readJson(listUrl, apiKey, fetchImpl);
    if (list === "unreadable") return { kind: "unreadable" };
    if (list.status === 401 || list.status === 403) return { kind: "denied" };
    if (list.status === 404) return { kind: "missing" };
    const parsed = parseSnapshotList(list.body);
    if (!parsed) return { kind: "unreadable" };
    const diff = query.snapshotId
      ? await loadDiff(origin, query, apiKey, fetchImpl)
      : { kind: "none" as const };
    return {
      kind: "list",
      query,
      items: parsed.items,
      nextCursor: parsed.nextCursor,
      diff,
    };
  } catch {
    return { kind: "unreadable" };
  }
}

async function loadDiff(
  origin: URL,
  query: SnapshotQuery,
  apiKey: string,
  fetchImpl: typeof fetch,
): Promise<DiffSection> {
  const snapshotId = query.snapshotId;
  if (!snapshotId) return { kind: "none" };
  const diffUrl = projectUrl(origin, query, `/snapshots/${snapshotId}/diff`);
  const diff = await readJson(diffUrl, apiKey, fetchImpl);
  if (diff === "unreadable") return { kind: "unreadable" };
  if (diff.status === 401 || diff.status === 403) return { kind: "denied" };
  if (diff.status === 404) return { kind: "missing" };
  const parsed = parseSnapshotDiff(diff.body);
  if (!parsed) return { kind: "unreadable" };
  return { kind: "diff", diff: parsed };
}

function field(name: string, label: string): string {
  return `<label>${escapeHtml(label)} <input name="${escapeHtml(name)}"></label>`;
}

function href(
  query: SnapshotQuery,
  snapshotId: string | null,
  cursor: string | null,
): string {
  const params = new URLSearchParams();
  params.set("organizationId", query.organizationId);
  params.set("workspaceId", query.workspaceId);
  params.set("projectId", query.projectId);
  if (snapshotId) params.set("snapshotId", snapshotId);
  if (cursor) params.set("cursor", cursor);
  return `/snapshots?${params.toString()}`;
}

function pathItems(paths: readonly string[]): string {
  if (paths.length === 0) return "<p>None.</p>";
  return `<ul>
${paths.map((path) => `<li>${escapeHtml(path)}</li>`).join("\n")}
</ul>`;
}

function renderDiff(section: DiffSection): string {
  if (section.kind === "none") return "";
  if (section.kind === "missing") return "<p>That snapshot was not found.</p>";
  if (section.kind === "denied") {
    return "<p>The key cannot read that snapshot.</p>";
  }
  if (section.kind === "unreadable")
    return "<p>The diff could not be read.</p>";
  return `<h2>Added</h2>
${pathItems(section.diff.added)}
<h2>Modified</h2>
${pathItems(section.diff.modified)}
<h2>Deleted</h2>
${pathItems(section.diff.deleted)}`;
}

export function renderSnapshots(model: SnapshotModel): string {
  const form = `<form method="get" action="/snapshots">
${field("organizationId", "Organization")}
${field("workspaceId", "Workspace")}
${field("projectId", "Project")}
<button type="submit">List</button>
</form>`;
  const body =
    model.kind === "unconfigured"
      ? "<p>Snapshots are not configured.</p>"
      : model.kind === "invalid"
        ? `<p>The project address is not valid.</p>\n${form}`
        : model.kind === "denied"
          ? `<p>The key cannot read that project.</p>\n${form}`
          : model.kind === "missing"
            ? `<p>That project was not found.</p>\n${form}`
            : model.kind === "unreadable"
              ? `<p>Snapshots could not be read.</p>\n${form}`
              : model.kind === "form"
                ? form
                : `${form}
${
  model.items.length === 0
    ? "<p>No snapshots.</p>"
    : `<ul>
${model.items
  .map((row) => {
    const link = escapeHtml(href(model.query, row.id, null));
    const git = row.gitCommit ?? "none";
    return `<li><a href="${link}">${escapeHtml(row.id)}</a> ${escapeHtml(row.createdAt)} <code>${escapeHtml(git)}</code></li>`;
  })
  .join("\n")}
</ul>`
}
${
  model.nextCursor
    ? `<p><a href="${escapeHtml(href(model.query, model.query.snapshotId, model.nextCursor))}">Next</a></p>`
    : ""
}
${renderDiff(model.diff)}`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Universal Brain snapshots</title>
</head>
<body>
<h1>Snapshots</h1>
<p><a href="/">Status</a> <a href="/search">Search</a></p>
${body}
</body>
</html>
`;
}
