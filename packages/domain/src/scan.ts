import path from "node:path";
import { DomainError } from "./errors.js";
import { parseUuid } from "./ids.js";
import type { OutboxPayload } from "./ports.js";

export const SCAN_FILE_LIMIT = 2_000;

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "json",
  "jsonl",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "yml",
  "yaml",
  "sql",
  "toml",
  "css",
  "html",
  "csv",
  "py",
  "go",
  "rs",
  "sh",
]);

export interface ManifestEntry {
  readonly path: string;
  readonly sha256: string | null;
}

export function parseScanRoots(value: string): readonly string[] {
  if (value.trim() === "") return [];
  return value
    .split(":")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

export function authorizeRoot(input: {
  readonly allowRealPaths: readonly string[];
  readonly requestedRealPath: string;
  readonly homeRealPath: string;
}): void {
  const requested = normalizeAbsolute(input.requestedRealPath);
  const home = normalizeAbsolute(input.homeRealPath);
  if (isHomeOrAncestor(requested, home)) {
    throw new DomainError("path_rejected");
  }
  const usable = input.allowRealPaths
    .map((entry) => normalizeAbsolute(entry))
    .filter((entry) => !isHomeOrAncestor(entry, home));
  if (usable.length === 0) throw new DomainError("scan_unconfigured");
  if (!usable.some((entry) => isInside(entry, requested))) {
    throw new DomainError("path_rejected");
  }
}

export function isSecretFilename(name: string): boolean {
  const base = name.toLowerCase();
  return (
    base === ".env" ||
    base.startsWith(".env.") ||
    base.endsWith(".pem") ||
    base.endsWith(".key") ||
    base === "id_rsa" ||
    base === "credentials.json"
  );
}

export function mediaTypeForPath(relativePath: string): string | null {
  const name = path.posix.basename(relativePath);
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return null;
  const extension = name.slice(dot + 1).toLowerCase();
  if (extension === "json" || extension === "jsonl") return "application/json";
  if (TEXT_EXTENSIONS.has(extension)) return "text/plain";
  return null;
}

export function assertRelativePath(value: string): string {
  if (value.length < 1 || value.length > 512) {
    throw new DomainError("path_rejected");
  }
  if (
    value.startsWith("/") ||
    value.includes("\\") ||
    value.includes("\0") ||
    value.includes("//")
  ) {
    throw new DomainError("path_rejected");
  }
  const parts = value.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new DomainError("path_rejected");
  }
  return value;
}

export function diffManifests(
  previous: readonly ManifestEntry[],
  next: readonly ManifestEntry[],
): {
  readonly added: readonly string[];
  readonly modified: readonly string[];
  readonly deleted: readonly string[];
} {
  const before = new Map(previous.map((entry) => [entry.path, entry.sha256]));
  const after = new Map(next.map((entry) => [entry.path, entry.sha256]));
  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];
  for (const [filePath, sha] of after) {
    if (!before.has(filePath)) added.push(filePath);
    else if (before.get(filePath) !== sha) modified.push(filePath);
  }
  for (const filePath of before.keys()) {
    if (!after.has(filePath)) deleted.push(filePath);
  }
  added.sort();
  modified.sort();
  deleted.sort();
  return { added, modified, deleted };
}

export function gitCommitFromHead(
  headText: string,
  refText: string | null,
): string | null {
  const head = headText.trim();
  if (/^[0-9a-f]{40}$/.test(head)) return head;
  const match = /^ref:\s+(\S+)$/.exec(head);
  const ref = match?.[1];
  if (!ref || ref.includes("..") || !/^refs\/[A-Za-z0-9._/-]+$/.test(ref)) {
    return null;
  }
  if (refText === null) return null;
  const sha = refText.trim().split("\n")[0] ?? "";
  return /^[0-9a-f]{40}$/.test(sha) ? sha : null;
}

export function encodePathCursor(relativePath: string): string {
  assertRelativePath(relativePath);
  return Buffer.from(relativePath, "utf8").toString("base64url");
}

export function parsePathCursor(value: string | undefined): string | null {
  if (value === undefined || value === "") return null;
  if (!/^[A-Za-z0-9_-]{1,800}$/.test(value)) {
    throw new DomainError("cursor_rejected");
  }
  const text = Buffer.from(value, "base64url").toString("utf8");
  return assertRelativePath(text);
}

export function parseOutboxPayload(value: unknown): OutboxPayload {
  if (typeof value !== "object" || value === null) {
    throw new DomainError("outbox_payload_rejected");
  }
  const record = value as Record<string, unknown>;
  if (record.kind === "scan") {
    if (
      typeof record.scanRunId !== "string" ||
      typeof record.projectId !== "string"
    ) {
      throw new DomainError("outbox_payload_rejected");
    }
    return {
      kind: "scan",
      scanRunId: parseUuid(record.scanRunId),
      projectId: parseUuid(record.projectId),
    };
  }
  const ingestionId = record.ingestionId;
  const projectId = record.projectId;
  const sourceObjectId = record.sourceObjectId;
  const sha256 = record.sha256;
  const eventId = record.eventId;
  if (
    typeof ingestionId !== "string" ||
    typeof projectId !== "string" ||
    typeof sourceObjectId !== "string" ||
    typeof sha256 !== "string" ||
    typeof eventId !== "string" ||
    !/^[0-9a-f]{64}$/.test(sha256)
  ) {
    throw new DomainError("outbox_payload_rejected");
  }
  return {
    kind: "ingestion",
    ingestionId: parseUuid(ingestionId),
    projectId: parseUuid(projectId),
    sourceObjectId: parseUuid(sourceObjectId),
    sha256,
    eventId: parseUuid(eventId),
  };
}

export async function settleScanAttempt(input: {
  readonly attempts: number;
  readonly limit: number;
  readonly run: () => Promise<void>;
  readonly fail: () => Promise<void>;
}): Promise<void> {
  try {
    await input.run();
  } catch (error) {
    if (input.attempts >= input.limit) await input.fail();
    throw error;
  }
}

function normalizeAbsolute(value: string): string {
  if (!value.startsWith("/")) throw new DomainError("path_rejected");
  const normalized = path.posix.normalize(value);
  if (normalized.includes("\0")) throw new DomainError("path_rejected");
  return normalized.length > 1 && normalized.endsWith("/")
    ? normalized.slice(0, -1)
    : normalized;
}

function isInside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(`${root}/`);
}

function isHomeOrAncestor(candidate: string, home: string): boolean {
  return home === candidate || home.startsWith(`${candidate}/`);
}
