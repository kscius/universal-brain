import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";

export class BackupError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = "BackupError";
    this.code = code;
  }
}

export const BACKUP_ID = /^backup-[0-9]{8}T[0-9]{6}Z$/;
export const EXPORT_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function pathsOverlap(left: string, right: string): boolean {
  const a = path.resolve(left);
  const b = path.resolve(right);
  return (
    a === b ||
    a.startsWith(`${b}${path.sep}`) ||
    b.startsWith(`${a}${path.sep}`)
  );
}

export function backupsToDelete(
  names: readonly string[],
  keep: number,
): string[] {
  if (!Number.isInteger(keep) || keep < 1) {
    throw new BackupError("backup_retention_rejected");
  }
  const matched = names.filter((name) => BACKUP_ID.test(name)).sort();
  const excess = matched.length - keep;
  if (excess <= 0) return [];
  return matched.slice(0, excess);
}

export function resolveBackupChild(root: string, id: string): string {
  if (!BACKUP_ID.test(id)) throw new BackupError("backup_path_rejected");
  return containedChild(root, id);
}

export function resolveExportChild(root: string, id: string): string {
  if (!EXPORT_ID.test(id)) throw new BackupError("backup_path_rejected");
  return containedChild(path.join(root, "exports"), id);
}

export async function countBackupSets(root: string): Promise<number> {
  let names: string[];
  try {
    names = await readdir(root);
  } catch (error) {
    if (isMissingDirectory(error)) return 0;
    throw error;
  }
  return names.filter((name) => BACKUP_ID.test(name)).length;
}

export async function pruneBackupSets(
  root: string,
  keep: number,
): Promise<readonly string[]> {
  const names = await readdir(root);
  const doomed = backupsToDelete(names, keep);
  for (const name of doomed) {
    const target = resolveBackupChild(root, name);
    const info = await lstat(target);
    if (info.isSymbolicLink()) continue;
    if (!info.isDirectory()) throw new BackupError("backup_path_rejected");
    await rm(target, { recursive: true });
  }
  return doomed;
}

function isMissingDirectory(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "ENOENT"
  );
}

function containedChild(root: string, id: string): string {
  if (
    id.includes("/") ||
    id.includes("\\") ||
    id.includes("\0") ||
    id.includes("..")
  ) {
    throw new BackupError("backup_path_rejected");
  }
  const resolvedRoot = path.resolve(root);
  const target = path.resolve(resolvedRoot, id);
  if (target !== path.join(resolvedRoot, id)) {
    throw new BackupError("backup_path_rejected");
  }
  if (!target.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new BackupError("backup_path_rejected");
  }
  return target;
}
