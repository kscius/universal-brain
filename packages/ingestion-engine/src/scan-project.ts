import { randomUUID } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  assertNoSecret,
  assertRelativePath,
  authorizeRoot,
  DomainError,
  gitCommitFromHead,
  isSecretFilename,
  mediaTypeForPath,
  SCAN_FILE_LIMIT,
  sha256Hex,
  type IndexerStore,
  type ObjectStore,
  type ScanDisposition,
  type StoredScanEntry,
} from "@universal-brain/domain";

const SKIP_DIRECTORIES = new Set([".git", "node_modules", "dist"]);

interface SeenFile {
  readonly relativePath: string;
  readonly fullPath: string;
  readonly size: number;
}

export async function runProjectScan(input: {
  readonly scanRunId: string;
  readonly store: IndexerStore;
  readonly objects: ObjectStore;
  readonly maxBytes: number;
  readonly scanRoots: readonly string[];
}): Promise<void> {
  const job = await input.store.getScanJob(input.scanRunId);
  if (!job || job.status === "succeeded" || job.status === "failed") return;
  const rootPath = await resolveAuthorizedRoot(job.rootPath, input.scanRoots);
  const files = await walk(rootPath);
  const previous = new Map(
    (await input.store.latestEntries(job.projectId)).map((entry) => [
      entry.path,
      entry.sha256,
    ]),
  );
  const entries: StoredScanEntry[] = [];
  for (const file of files) {
    entries.push(
      await classify(file, previous.get(file.relativePath) ?? null, input),
    );
  }
  await input.store.saveSnapshot({
    snapshotId: randomUUID(),
    scanRunId: job.scanRunId,
    projectId: job.projectId,
    gitCommit: await readCommit(rootPath),
    entries,
  });
}

async function resolveAuthorizedRoot(
  rootPath: string,
  scanRoots: readonly string[],
): Promise<string> {
  const homeRealPath = await realpath(os.homedir());
  const allowRealPaths: string[] = [];
  for (const root of scanRoots) allowRealPaths.push(await realpath(root));
  const requestedRealPath = await realpath(rootPath);
  authorizeRoot({ allowRealPaths, requestedRealPath, homeRealPath });
  return requestedRealPath;
}

async function walk(root: string): Promise<SeenFile[]> {
  const found: SeenFile[] = [];
  await visit(root, root, found);
  found.sort((left, right) =>
    left.relativePath.localeCompare(right.relativePath),
  );
  return found;
}

async function visit(
  dir: string,
  root: string,
  found: SeenFile[],
): Promise<void> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    if (found.length >= SCAN_FILE_LIMIT) {
      throw new DomainError("scan_limit_exceeded");
    }
    const fullPath = path.join(dir, entry.name);
    const info = await lstat(fullPath);
    if (info.isSymbolicLink()) continue;
    if (info.isDirectory()) {
      if (SKIP_DIRECTORIES.has(entry.name)) continue;
      await visit(fullPath, root, found);
      continue;
    }
    if (!info.isFile()) continue;
    const relativePath = assertRelativePath(
      path.relative(root, fullPath).split(path.sep).join("/"),
    );
    found.push({ relativePath, fullPath, size: info.size });
  }
}

async function classify(
  file: SeenFile,
  previousSha: string | null,
  input: {
    readonly objects: ObjectStore;
    readonly maxBytes: number;
  },
): Promise<StoredScanEntry> {
  const base = path.posix.basename(file.relativePath);
  const filename = /^[A-Za-z0-9._-]{1,200}$/.test(base) ? base : null;
  if (file.size > input.maxBytes) {
    return entry(file, null, "skipped_oversize", null, filename);
  }
  if (file.size === 0) {
    return entry(file, null, "skipped_binary", null, filename);
  }
  if (isSecretFilename(base)) {
    const bytes = await readFile(file.fullPath);
    return entry(file, sha256Hex(bytes), "skipped_secret", null, filename);
  }
  const mediaType = mediaTypeForPath(file.relativePath);
  if (!mediaType) {
    return entry(file, null, "skipped_binary", null, filename);
  }
  const bytes = new Uint8Array(await readFile(file.fullPath));
  const sha256 = sha256Hex(bytes);
  try {
    assertNoSecret(bytes);
  } catch (error) {
    if (error instanceof DomainError && error.code === "secret_rejected") {
      return entry(file, sha256, "skipped_secret", null, filename);
    }
    throw error;
  }
  if (previousSha === sha256) {
    return entry(file, sha256, "unchanged", mediaType, filename);
  }
  await input.objects.put(bytes);
  return entry(file, sha256, "stored", mediaType, filename);
}

function entry(
  file: SeenFile,
  sha256: string | null,
  disposition: ScanDisposition,
  mediaType: string | null,
  filename: string | null,
): StoredScanEntry {
  return {
    relativePath: file.relativePath,
    sha256,
    sizeBytes: file.size,
    disposition,
    mediaType,
    filename,
  };
}

async function readCommit(root: string): Promise<string | null> {
  const gitDir = path.join(root, ".git");
  try {
    const info = await lstat(gitDir);
    if (info.isSymbolicLink() || !info.isDirectory()) return null;
    const head = await readFile(path.join(gitDir, "HEAD"), "utf8");
    const ref = /^ref:\s+(\S+)$/.exec(head.trim())?.[1];
    if (!ref) return gitCommitFromHead(head, null);
    if (ref.includes("..") || !ref.startsWith("refs/")) return null;
    const refPath = path.resolve(gitDir, ref);
    const gitRoot = path.resolve(gitDir);
    if (!refPath.startsWith(`${gitRoot}${path.sep}`)) return null;
    return gitCommitFromHead(head, await readFile(refPath, "utf8"));
  } catch {
    return null;
  }
}
